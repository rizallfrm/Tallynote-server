import { Op, QueryTypes } from "sequelize";
import {
  Activity, AppNotification, Note, User, UserSetting, sequelize,
} from "../models/index.js";
import { emailConfigured, sendEmail } from "./mailer.js";
import { link, notify } from "./collabNotifier.js";
import { pushInApp } from "./inapp.js";
import { memoryFor } from "./memory.js";
import { localDay, localMin, okTz, toMin } from "./quiet.js";

const MIN = 60 * 1000;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const paragraphs = (t) => String(t).split("\n").map((l) => `<p style="margin:6px 0">${esc(l) || "&nbsp;"}</p>`).join("");
let lastCleanup = 0;

/* ---------- Surat masa depan ---------- */
async function sendDueLetters() {
  const rows = await Note.findAll({
    where: { kind: "letter", status: "open", remind_at: { [Op.lte]: new Date() } },
    order: [["remind_at", "ASC"]], limit: 20,
  });
  for (const n of rows) {
    const [claimed] = await Note.update({ status: "sending" }, { where: { id: n.id, status: "open" } });
    if (!claimed) continue;
    const meta = { ...(n.meta || {}) };
    try {
      const user = await User.findByPk(n.user_id, { attributes: ["id", "name", "email"] });
      if (!user) continue;
      if (!emailConfigured()) throw new Error("SMTP belum dikonfigurasi");
      const written = new Date(n.created_at).toLocaleDateString("id-ID", { dateStyle: "long" });
      const text = `Kamu menulis surat ini pada ${written}:\n\n${n.body}`;
      await sendEmail({
        to: user.email, subject: `Surat untuk dirimu: ${n.title}`, text,
        html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#2b2723">
          <h2 style="color:#6a7850">${esc(n.title)}</h2>${paragraphs(text)}
          <p><a href="${esc(link("/notes?kind=letter"))}" style="color:#6a7850">Buka di Tallynote</a></p></div>`,
      });
      await n.update({ status: "sent", meta: { ...meta, sent_at: new Date().toISOString() } });
      await pushInApp(n.user_id, {
        type: "letter", title: "Surat dari dirimu di masa lalu", body: n.title, link: "/notes?kind=letter", key: `letter:${n.id}`,
      });
    } catch (e) {
      const tries = (meta.tries || 0) + 1;
      console.error(`Surat #${n.id} gagal (${tries}):`, e.message);
      await n.update({
        status: tries >= 5 ? "failed" : "open",
        remind_at: tries >= 5 ? n.remind_at : new Date(Date.now() + 30 * MIN),
        meta: { ...meta, tries, last_error: String(e.message).slice(0, 200) },
      });
    }
  }
}

/* ---------- Pengingat tinjau keputusan ---------- */
async function notifyDueDecisions() {
  const rows = await Note.findAll({
    where: { kind: "decision", status: "open", remind_at: { [Op.lte]: new Date() } }, limit: 50,
  });
  for (const n of rows) {
    if (n.meta?.review_notified) continue;
    await n.update({ meta: { ...n.meta, review_notified: true } });
    const made = new Date(n.created_at).toLocaleDateString("id-ID", { dateStyle: "long" });
    await notify({
      userIds: [n.user_id], type: "update", key: `decision_review:${n.id}`,
      text: [`🧭 *Waktunya meninjau keputusan*`, `Keputusan: *${n.title}*`,
        `Kamu mencatatnya pada ${made}. Bagaimana hasilnya?`, "", link("/notes?kind=decision")].join("\n"),
    });
  }
}

/* ---------- Briefing pagi ---------- */
const hm = (d, tz) => new Date(d).toLocaleTimeString("id-ID", { timeZone: tz, hour: "2-digit", minute: "2-digit" });

async function buildBriefing(user, tz, day) {
  const todays = await Activity.findAll({
    where: {
      user_id: user.id, status: { [Op.ne]: "completed" },
      [Op.or]: [
        { activity_date: day },
        sequelize.where(sequelize.fn("DATE", sequelize.fn("timezone", tz, sequelize.col("deadline_at"))), day),
      ],
    },
    order: [["deadline_at", "ASC NULLS LAST"], ["id", "ASC"]], limit: 20,
  });
  const overdue = await Activity.count({
    where: { user_id: user.id, status: { [Op.ne]: "completed" }, deadline_at: { [Op.lt]: new Date() } },
  });
  const mem = (await memoryFor(user.id, day))[0];
  const memItem = mem?.activities[0] || mem?.notes[0];

  const name = (user.name || "").split(" ")[0] || "kamu";
  const lines = [`☀️ *Selamat pagi, ${name}!*`];
  if (todays.length) {
    lines.push(`Hari ini ada ${todays.length} hal:`);
    todays.slice(0, 6).forEach((a) => lines.push(`• ${a.title}${a.deadline_at ? ` (deadline ${hm(a.deadline_at, tz)})` : ""}`));
    if (todays.length > 6) lines.push(`…dan ${todays.length - 6} lainnya`);
  } else lines.push("Belum ada rencana untuk hari ini. Mau mencatat satu hal kecil?");
  if (overdue) lines.push(`⚠️ ${overdue} tugas melewati deadline.`);
  if (memItem) lines.push(`🕰️ ${mem.label}: “${memItem.title || String(memItem.body).slice(0, 80)}”`);
  lines.push("", link("/"));
  return lines.join("\n");
}

async function sendBriefings() {
  const rows = await UserSetting.findAll({
    where: { briefing_enabled: true },
    include: [{ model: User, attributes: ["id", "name", "email", "timezone", "email_verified_at"] }],
  });
  for (const s of rows) {
    try {
      const user = s.User;
      if (!user) continue;
      const tz = okTz(user.timezone);
      const diff = localMin(tz) - toMin(s.briefing_time);
      if (diff < 0 || diff > 180) continue; // hanya dalam 3 jam setelah jam briefing

      const key = `briefing:${localDay(tz)}`;
      if (await AppNotification.count({ where: { user_id: user.id, event_key: key } })) continue;

      const text = await buildBriefing(user, tz, localDay(tz));
      await notify({ userIds: [user.id], type: "update", key, text }); // notifikasi dalam aplikasi + WhatsApp
      if (s.notify_email !== false && user.email_verified_at && emailConfigured()) {
        await sendEmail({
          to: user.email, subject: "Ringkasan pagi Tallynote", text: text.replace(/\*/g, ""),
          html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#2b2723">${paragraphs(text.replace(/\*/g, ""))}</div>`,
        }).catch((e) => console.error("Briefing email gagal:", e.message));
      }
    } catch (e) {
      console.error("Briefing gagal:", e.name, e.message || "(tanpa pesan)");
    }
  }
}

export async function runLifeJobs() {
  for (const job of [sendDueLetters, notifyDueDecisions, sendBriefings]) {
    try { await job(); }
    catch (e) { console.error(`Life job ${job.name} error:`, e.name, e.message || "(tanpa pesan)"); }
  }
  if (Date.now() - lastCleanup > 24 * 60 * MIN) {
    lastCleanup = Date.now();
    await AppNotification.destroy({ where: { created_at: { [Op.lt]: new Date(Date.now() - 90 * 24 * 60 * MIN) } } })
      .catch(() => {});
  }
}

/** Waktu (ms) pekerjaan terjadwal berikutnya, atau Infinity. Dipakai penjadwal hemat database. */
export async function nextLifeJobAt(now = Date.now()) {
  let next = Infinity;

  const [n] = await sequelize.query(
    `SELECT MIN(remind_at) AS t FROM notes
      WHERE status = 'open' AND remind_at IS NOT NULL
        AND (kind = 'letter' OR (kind = 'decision' AND NOT jsonb_exists(meta, 'review_notified')))`,
    { type: QueryTypes.SELECT }
  );
  if (n?.t) { const t = new Date(n.t).getTime(); if (Number.isFinite(t)) next = Math.min(next, t); }

  const briefs = await sequelize.query(
    `SELECT s.briefing_time AS t, u.timezone AS tz FROM user_settings s
       JOIN users u ON u.id = s.user_id WHERE s.briefing_enabled = true`,
    { type: QueryTypes.SELECT }
  );
  for (const b of briefs) {
    const delta = ((toMin(b.t) - localMin(okTz(b.tz)) + 1440) % 1440) || 1440;
    next = Math.min(next, now + delta * MIN);
  }
  return next;
}