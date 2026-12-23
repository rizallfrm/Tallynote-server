import crypto from "crypto";
import { Op } from "sequelize";
import {
  Activity, Category, User, UserSetting, WaInbound, WaSession, sequelize,
} from "../models/index.js";
import { normalizePhone } from "../utils/phone.js";
import { link } from "./collabNotifier.js";
import { extractActivities } from "./gemini.service.js";
import { localDay, okTz } from "./quiet.js";
import { refreshDailySummary } from "./summary.service.js";
import { MediaError, fetchAudio } from "./waMedia.js";
import * as Msg from "./waMessages.js";
import { sendWhatsApp } from "./whatsapp.js";

const MIN = 60 * 1000;
const SESSION_MIN = 10;
const MAX_TEXT = 2000;
const MAX_ITEMS = 5;
const AI_LIMIT = 20;              // permintaan AI per user
const AI_WINDOW = 15 * MIN;
const STATUSES = ["planned", "in_progress", "completed"];

/* ================= Tanggal ================= */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const validDate = (s) => {
  if (!DATE_RE.test(s || "")) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
};

// jam dinding di zona waktu user -> Date (UTC)
export function zonedToDate(day, time, tz) {
  const want = Date.parse(`${day}T${time}:00Z`);
  const wall = (ms) => Date.parse(`${new Date(ms).toLocaleString("sv-SE", { timeZone: tz }).replace(" ", "T")}Z`);
  let ms = want;
  for (let i = 0; i < 2; i++) ms += want - wall(ms);
  return new Date(ms);
}

const dayLabel = (d, tz) =>
  `${d.toLocaleDateString("id-ID", { timeZone: tz, weekday: "long" })} ${localDay(tz, d)}`;

/* ================= Pembatas AI ================= */
const hits = new Map();
function overLimit(userId) {
  const now = Date.now();
  const recent = (hits.get(userId) || []).filter((t) => now - t < AI_WINDOW);
  if (recent.length < AI_LIMIT) recent.push(now);
  else return true;
  hits.set(userId, recent);
  return false;
}

/* ================= Perintah ================= */
export function parseCommand(message) {
  const m = String(message || "").match(/^\s*\/tally(?:\s+([\s\S]*))?$/i);
  if (!m) return null;
  const rest = (m[1] || "").trim();
  const word = rest.toLowerCase();
  if (!rest || word === "mulai" || word === "start") return { name: "start" };
  if (word === "help" || word === "bantuan") return { name: "help" };
  if (word === "list" || word === "daftar") return { name: "list" };
  if (word === "batal" || word === "undo") return { name: "undo" };
  if (word === "stop" || word === "berhenti") return { name: "stop" };
  const done = word.match(/^(?:selesai|done)(?:\s+(\d{1,3}))?$/);
  if (done) return { name: "done", n: done[1] ? Number(done[1]) : null };
  return { name: "record", text: rest };
}

// milik Together diubah dari ruangnya, jadi tidak ikut di sini
const openWhere = (user) => ({
  user_id: user.id, status: { [Op.ne]: "completed" },
  workspace_task_id: null, workspace_meeting_id: null,
});

async function listOpen(user, session, tz) {
  const rows = await Activity.findAll({
    where: openWhere(user),
    order: [[sequelize.literal("deadline_at IS NULL"), "ASC"], ["deadline_at", "ASC"], ["id", "DESC"]],
    limit: 10,
  });
  await session.update({ last_list_ids: rows.map((a) => a.id) });
  return Msg.list(rows, tz);
}

async function markDone(user, session, n) {
  const id = n ? session.last_list_ids?.[n - 1] : null;
  if (!id) return Msg.badNumber();
  const a = await Activity.findOne({
    where: { id, user_id: user.id, workspace_task_id: null, workspace_meeting_id: null },
  });
  if (!a) return Msg.gone();
  if (a.status === "completed") return Msg.alreadyDone(a);
  await a.update({ status: "completed" });
  await refreshDailySummary(user.id, a.activity_date);

  const left = await Activity.count({ where: openWhere(user) });
  const next = await Activity.findOne({
    where: { ...openWhere(user), deadline_at: { [Op.gt]: new Date() } },
    order: [["deadline_at", "ASC"]],
  });
  return Msg.done(a, { left, next });
}

async function undo(user, session) {
  const ids = session.last_created_ids || [];
  const rows = ids.length ? await Activity.findAll({ where: { id: ids, user_id: user.id } }) : [];
  await session.update({ last_created_ids: [] });
  if (!rows.length) return Msg.nothingToUndo();
  for (const a of rows) await a.destroy();
  for (const d of new Set(rows.map((a) => a.activity_date))) await refreshDailySummary(user.id, d);
  return Msg.undone(rows);
}

/* ================= Mencatat ================= */
// dipakai oleh pesan WhatsApp dan halaman rekam suara di aplikasi
async function capture(user, session, tz, { text, audio }) {
  if (overLimit(String(user.id)))
    throw new MediaError("Terlalu banyak permintaan. Coba lagi beberapa menit lagi.", 429);

  const cats = (await Category.findAll({ where: { is_active: true }, order: [["id", "ASC"]] }))
    .filter((c) => c.name !== "Kolaborasi"); // khusus tugas dan meeting Together
  if (!cats.length) throw new MediaError("Belum ada kategori aktif di Tallynote, jadi kegiatan belum bisa dicatat.");

  const now = new Date();
  const today = localDay(tz, now);
  const out = await extractActivities({
    text: text?.slice(0, MAX_TEXT), audio,
    categories: cats.map((c) => c.name),
    now: `${dayLabel(now, tz)} pukul ${now.toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" })}`,
    calendar: Array.from({ length: 14 }, (_, i) => dayLabel(new Date(+now + i * 24 * 60 * MIN), tz)).join(", "),
  });

  const source = (audio ? out.transcript : text).slice(0, MAX_TEXT);
  const heard = audio ? source : "";
  const items = out.activities.filter((i) => String(i?.title || "").trim()).slice(0, MAX_ITEMS);

  const rows = [];
  const past = [];
  for (const i of items) {
    const title = String(i.title).trim().slice(0, 200);
    const status = STATUSES.includes(i.status) ? i.status : "planned";
    const day = validDate(i.deadline_date);
    const hasTime = TIME_RE.test(i.deadline_time || "");
    const deadline = day ? zonedToDate(day, hasTime ? i.deadline_time : "23:59", tz) : null;

    // deadline yang sudah lewat hampir pasti salah dengar: jangan disimpan diam-diam
    if (deadline && deadline < now && status !== "completed") { past.push({ title, deadline }); continue; }

    const cat = cats.find((c) => c.name.toLowerCase() === String(i.category || "").trim().toLowerCase())
      || cats.find((c) => c.name === "Lainnya") || cats[0];
    rows.push({
      cat, noTime: !!deadline && !hasTime,
      data: {
        user_id: user.id, category_id: cat.id, title, status, deadline_at: deadline,
        // sama seperti tugas Together: yang direncanakan muncul di kalender pada hari deadline
        activity_date: validDate(i.activity_date) || (status === "planned" && day) || today,
        activity_input: source || title, description: source || title,
      },
    });
  }

  const created = await sequelize.transaction((transaction) =>
    Promise.all(rows.map((r) => Activity.create(r.data, { transaction }))));
  if (created.length) {
    await session.update({ last_created_ids: created.map((a) => a.id) });
    for (const d of new Set(created.map((a) => a.activity_date))) await refreshDailySummary(user.id, d);
  }

  return {
    audio: !!audio,
    items: created.map((activity, k) => ({
      activity, category: rows[k].cat.name, noTime: rows[k].noTime, url: link(`/activities/${activity.id}`),
    })),
    past, tz, heard,
    remindersOff: created.some((a) => a.deadline_at && a.status !== "completed") && !user.UserSetting?.notify_whatsapp,
  };
}

const answerFor = (r) => (r.items.length || r.past.length ? Msg.recorded(r) : Msg.nothingFound(r));

/* Rekaman dari halaman /rekam: hasilnya ditampilkan di aplikasi, konfirmasinya dikirim ke WhatsApp */
export async function recordFromApp(userId, audio, { notify }) {
  const user = await User.findByPk(userId, { include: [UserSetting] });
  const [session] = await WaSession.findOrCreate({ where: { user_id: user.id } });
  const result = await capture(user, session, okTz(user.timezone), { audio });

  const toWhatsApp = notify && !!user.phone && !!user.phone_verified_at && result.items.length > 0;
  if (toWhatsApp) // tidak ditunggu: catatan sudah tersimpan walau pesan gagal terkirim
    sendWhatsApp({ to: user.phone, text: answerFor(result) })
      .catch((e) => console.error(`Konfirmasi WA (user #${user.id}) gagal:`, e.message));

  return {
    heard: result.heard,
    whatsapp: toWhatsApp,
    items: result.items.map(({ activity: a, category, noTime }) => ({
      id: a.id, title: a.title, status: a.status, deadline_at: a.deadline_at, category, no_time: noTime,
    })),
    past: result.past.map((p) => ({ title: p.title, deadline_at: p.deadline })),
  };
}

/* ================= Pesan masuk ================= */
const active = (s) => !!s?.active_until && new Date(s.active_until) > new Date();
const extend = (s) => s.update({ active_until: new Date(Date.now() + SESSION_MIN * MIN) });

// true hanya untuk pesan yang belum pernah diproses
let lastCleanup = 0;
async function claim(b) {
  const raw = [b.device, b.sender, b.timestamp, b.inboxid, b.message, b.url].map((v) => v ?? "").join("\u0000");
  const message_key = crypto.createHash("sha256").update(raw).digest("hex");
  if (Date.now() - lastCleanup > 60 * MIN) {
    lastCleanup = Date.now();
    await WaInbound.destroy({ where: { created_at: { [Op.lt]: new Date(Date.now() - 3 * 24 * 60 * MIN) } } });
  }
  return (await WaInbound.findOrCreate({ where: { message_key } }))[1];
}

export async function handleInbound(b) {
  if (b.member) return; // pesan grup
  const phone = normalizePhone(b.sender);
  if (!phone || phone === normalizePhone(b.device)) return;

  const cmd = parseCommand(b.message);
  const user = await User.findOne({
    where: { phone, phone_verified_at: { [Op.ne]: null } },
    include: [UserSetting],
    order: [["phone_verified_at", "DESC"]],
  });
  const reply = (text) => sendWhatsApp({ to: phone, text });

  if (!user) {
    if (cmd && !overLimit(`tamu:${phone}`) && (await claim(b)))
      await reply(Msg.notLinked(link("/settings?tab=notif")));
    return;
  }

  const [session] = await WaSession.findOrCreate({ where: { user_id: user.id } });
  if (!cmd && !active(session)) return; // tanpa /tally, asisten diam
  if (!(await claim(b))) return;

  // tanpa isi pesan: cukup untuk memastikan Fonnte meneruskan file voice note
  console.log(`WA masuk (user #${user.id}): perintah=${cmd?.name || "-"} file=${b.url ? b.extension || "ya" : "tidak"}`);

  const tz = okTz(user.timezone);
  try {
    switch (cmd?.name) {
      case "help": return await reply(Msg.help(link("/rekam")));
      case "list": return await reply(await listOpen(user, session, tz));
      case "done": return await reply(await markDone(user, session, cmd.n));
      case "undo": return await reply(await undo(user, session));
      case "stop":
        await session.update({ active_until: null });
        return await reply(Msg.stopped());
      case "start":
        if (b.url) break; // file dengan keterangan "/tally": langsung diproses
        await extend(session);
        return await reply(Msg.started(user, SESSION_MIN, link("/rekam")));
      default:
    }

    let input;
    if (b.url) {
      input = { audio: await fetchAudio(b) };
    } else {
      const text = (cmd ? cmd.text : String(b.message || "")).trim();
      // penanda dari Fonnte untuk pesan bukan teks yang filenya tidak ikut dikirim
      if (!text || /^non[- ]?text message$/i.test(text))
        return await reply(Msg.noFile(link("/rekam")));
      input = { text };
    }

    const answer = answerFor(await capture(user, session, tz, input));
    await extend(session);
    await reply(answer);
  } catch (e) {
    console.error(`Asisten WA (user #${user.id}) gagal:`, e.name, e.message);
    const known = e.name === "AiError" || e.name === "MediaError";
    await reply(known ? Msg.failed(e.message.replace(/,? atau isi manual/, "")) : Msg.crashed())
      .catch((err) => console.error("Balasan WA gagal:", err.message));
  }
}

// pesan dari nomor yang sama diproses berurutan: "/tally" selesai sebelum voice note setelahnya
const queues = new Map();
export function enqueueInbound(body) {
  const key = String(body.sender || "");
  const job = (queues.get(key) || Promise.resolve())
    .then(() => handleInbound(body))
    .catch((e) => console.error("Webhook WA error:", e.name, e.message));
  queues.set(key, job);
  job.finally(() => { if (queues.get(key) === job) queues.delete(key); });
  return job;
}