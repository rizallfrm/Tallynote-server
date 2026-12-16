import { Op } from "sequelize";
import { Activity, Category, Note, Project } from "../models/index.js";
import { refreshDailySummary, todayStr } from "../services/summary.service.js";

const KINDS = ["idea", "thought", "quote", "dream", "decision", "letter", "bucket"];
const STATUSES = ["open", "done", "archived"];
const MOODS = ["senang", "biasa", "aneh", "seram"];
const SYSTEM = ["review_notified", "sent_at", "tries", "last_error", "activity_id"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const str = (v, n) => String(v ?? "").trim().slice(0, n);
const pickSystem = (m = {}) => Object.fromEntries(SYSTEM.filter((k) => m[k] !== undefined).map((k) => [k, m[k]]));

function cleanMeta(kind, m = {}) {
  if (kind === "quote") return { author: str(m.author, 150), source: str(m.source, 150) };
  if (kind === "dream") return { mood: MOODS.includes(m.mood) ? m.mood : "" };
  if (kind === "decision") {
    const r = Number(m.rating);
    return {
      options: str(m.options, 1000), expected: str(m.expected, 1000), outcome: str(m.outcome, 2000),
      rating: Number.isInteger(r) && r >= 1 && r <= 5 ? r : null,
    };
  }
  if (kind === "bucket") {
    const y = Number(m.target_year);
    return { target_year: Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : null };
  }
  return {};
}

function parse(b, kind) {
  const title = str(b.title, 200);
  const body = String(b.body ?? "").trim().slice(0, 10000);
  if (kind === "decision" && !title) return { error: "Tulis keputusan yang kamu ambil" };
  if (kind === "bucket" && !title) return { error: "Tulis hal yang ingin kamu lakukan" };
  if (kind === "letter" && !title) return { error: "Beri judul surat" };
  if (kind !== "bucket" && !body) return { error: "Isi catatan tidak boleh kosong" };

  let remind_at = null;
  if (kind === "letter" || kind === "decision") {
    if (b.remind_at) {
      remind_at = new Date(b.remind_at);
      if (Number.isNaN(+remind_at)) return { error: "Tanggal pengingat tidak valid" };
    } else if (kind === "letter") return { error: "Pilih kapan surat dikirim" };
  }
  const note_date = DATE_RE.test(b.note_date || "") ? b.note_date : todayStr();
  return { data: { title: title || null, body, remind_at, note_date, meta: cleanMeta(kind, b.meta) } };
}

async function projectOk(userId, pid) {
  if (!pid) return { id: null };
  const p = await Project.findOne({ where: { id: pid, user_id: userId } });
  return p ? { id: p.id } : { error: true };
}
const findOwn = (req) => Note.findOne({ where: { id: req.params.nid, user_id: req.user.id } });
const soon = () => Date.now() + 2 * 60000;

export const list = async (req, res, next) => {
  try {
    const { kind, status, q, project_id } = req.query;
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(50, parseInt(req.query.limit) || 20);
    const where = { user_id: req.user.id };
    if (KINDS.includes(kind)) where.kind = kind;
    if (STATUSES.includes(status)) where.status = status;
    if (/^\d+$/.test(project_id || "")) where.project_id = project_id;
    if (q && q.trim()) {
      const like = `%${q.trim().replace(/[%_\\]/g, "\\$&")}%`;
      where[Op.or] = [{ title: { [Op.iLike]: like } }, { body: { [Op.iLike]: like } }];
    }
    const { rows, count } = await Note.findAndCountAll({
      where, limit, offset: (page - 1) * limit,
      order: kind === "letter" ? [["remind_at", "DESC"]] : [["is_pinned", "DESC"], ["note_date", "DESC"], ["id", "DESC"]],
    });
    res.json({ items: rows, total: count, page, pages: Math.max(1, Math.ceil(count / limit)) });
  } catch (e) { next(e); }
};

export const create = async (req, res, next) => {
  try {
    const kind = req.body.kind;
    if (!KINDS.includes(kind)) return res.status(422).json({ message: "Jenis catatan tidak valid" });
    const { data, error } = parse(req.body, kind);
    if (error) return res.status(422).json({ message: error });
    if (kind === "letter" && +data.remind_at < soon())
      return res.status(422).json({ message: "Waktu pengiriman surat harus di masa depan" });
    if ((await Note.count({ where: { user_id: req.user.id } })) >= 5000)
      return res.status(400).json({ message: "Batas 5000 catatan tercapai" });
    if (kind === "letter" && (await Note.count({ where: { user_id: req.user.id, kind: "letter", status: "open" } })) >= 20)
      return res.status(400).json({ message: "Maksimal 20 surat yang menunggu dikirim" });
    const pr = await projectOk(req.user.id, req.body.project_id);
    if (pr.error) return res.status(400).json({ message: "Proyek tidak ditemukan" });

    res.status(201).json(await Note.create({ ...data, kind, user_id: req.user.id, project_id: pr.id, status: "open" }));
  } catch (e) { next(e); }
};

export const update = async (req, res, next) => {
  try {
    const note = await findOwn(req);
    if (!note) return res.status(404).json({ message: "Catatan tidak ditemukan" });
    if (note.kind === "letter" && ["sending", "sent"].includes(note.status))
      return res.status(400).json({ message: "Surat yang sudah terkirim tidak bisa diubah" });

    const merged = {
      title: note.title, body: note.body, remind_at: note.remind_at, note_date: note.note_date, meta: note.meta, ...req.body,
    };
    const { data, error } = parse(merged, note.kind);
    if (error) return res.status(422).json({ message: error });

    const patch = { ...data, meta: { ...pickSystem(note.meta), ...data.meta } };
    const oldRemind = note.remind_at ? +new Date(note.remind_at) : 0;
    const newRemind = patch.remind_at ? +patch.remind_at : 0;

    if (note.kind === "letter" && newRemind !== oldRemind && newRemind < soon())
      return res.status(422).json({ message: "Waktu pengiriman surat harus di masa depan" });
    if (note.kind === "decision" && newRemind !== oldRemind) delete patch.meta.review_notified; // pengingat dimulai ulang

    if (req.body.project_id !== undefined) {
      const pr = await projectOk(req.user.id, req.body.project_id);
      if (pr.error) return res.status(400).json({ message: "Proyek tidak ditemukan" });
      patch.project_id = pr.id;
    }
    if (req.body.is_pinned !== undefined) patch.is_pinned = !!req.body.is_pinned;
    if (req.body.status !== undefined) {
      if (note.kind === "letter" || !STATUSES.includes(req.body.status))
        return res.status(422).json({ message: "Status tidak valid" });
      patch.status = req.body.status;
    }
    await note.update(patch);
    res.json(note);
  } catch (e) { next(e); }
};

export const remove = async (req, res, next) => {
  try {
    const n = await findOwn(req);
    if (!n) return res.status(404).json({ message: "Catatan tidak ditemukan" });
    await n.destroy();
    res.json({ message: "Catatan dihapus" });
  } catch (e) { next(e); }
};

// POST /notes/:nid/convert -> membuat aktivitas (berstatus Direncanakan) dari ide, pikiran, atau bucket list
export const convert = async (req, res, next) => {
  try {
    const note = await findOwn(req);
    if (!note) return res.status(404).json({ message: "Catatan tidak ditemukan" });
    if (!["idea", "thought", "bucket"].includes(note.kind))
      return res.status(400).json({ message: "Jenis catatan ini tidak bisa dijadikan tugas" });

    const cat = req.body.category_id
      ? await Category.findOne({ where: { id: req.body.category_id, is_active: true } })
      : (await Category.findOne({ where: { name: "Lainnya", is_active: true } })) ||
        (await Category.findOne({ where: { is_active: true }, order: [["id", "ASC"]] }));
    if (!cat) return res.status(400).json({ message: "Kategori tidak valid" });

    const date = DATE_RE.test(req.body.activity_date || "") ? req.body.activity_date : todayStr();
    let deadline = null;
    if (req.body.deadline_at) {
      deadline = new Date(req.body.deadline_at);
      if (Number.isNaN(+deadline)) return res.status(422).json({ message: "Deadline tidak valid" });
    }
    const title = (note.title || note.body.split("\n")[0] || "Tugas").slice(0, 200);
    const text = note.body || title;

    const a = await Activity.create({
      user_id: req.user.id, category_id: cat.id, activity_date: date, title,
      activity_input: text, description: text, status: "planned", deadline_at: deadline,
      project_id: note.project_id, ai_generated: false,
    });
    await refreshDailySummary(req.user.id, date);
    await note.update({ status: "done", meta: { ...note.meta, activity_id: a.id } });
    res.status(201).json({ activity_id: a.id });
  } catch (e) { next(e); }
};