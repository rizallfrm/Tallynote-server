import { AppNotification, MoodCheckin } from "../models/index.js";
import { memoryFor } from "../services/memory.js";
import { todayStr } from "../services/summary.service.js";

const addDays = (s, n) => {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export const memory = async (req, res, next) => {
  try { res.json(await memoryFor(req.user.id, todayStr())); } catch (e) { next(e); }
};

/* ---------- suasana hati ---------- */
export const moodList = async (req, res, next) => {
  try {
    const days = Math.min(120, Math.max(1, parseInt(req.query.days) || 30));
    const today = todayStr();
    const rows = await MoodCheckin.findAll({
      where: { user_id: req.user.id }, order: [["day", "DESC"]], limit: days,
    });
    const since = addDays(today, -(days - 1));
    const list = rows.filter((r) => r.day >= since).map((r) => ({ day: r.day, mood: r.mood }));
    res.json({ today: list.find((r) => r.day === today)?.mood ?? null, days: list });
  } catch (e) { next(e); }
};

export const moodSet = async (req, res, next) => {
  try {
    const mood = Number(req.body.mood);
    if (!Number.isInteger(mood) || mood < 1 || mood > 5) return res.status(422).json({ message: "Pilih 1 sampai 5" });
    const today = todayStr();
    const day = /^\d{4}-\d{2}-\d{2}$/.test(req.body.day || "") ? req.body.day : today;
    if (day > today || day < addDays(today, -7)) return res.status(422).json({ message: "Hanya 7 hari terakhir yang bisa diisi" });

    const [row, created] = await MoodCheckin.findOrCreate({ where: { user_id: req.user.id, day }, defaults: { mood } });
    if (!created) await row.update({ mood });
    res.json({ day, mood });
  } catch (e) { next(e); }
};

/* ---------- notifikasi dalam aplikasi ---------- */
export const notifList = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(50, parseInt(req.query.limit) || 20);
    const { rows, count } = await AppNotification.findAndCountAll({
      where: { user_id: req.user.id }, order: [["id", "DESC"]], limit, offset: (page - 1) * limit,
    });
    res.json({ items: rows, total: count, page, pages: Math.max(1, Math.ceil(count / limit)) });
  } catch (e) { next(e); }
};

export const notifCount = async (req, res, next) => {
  try { res.json({ unread: await AppNotification.count({ where: { user_id: req.user.id, read_at: null } }) }); }
  catch (e) { next(e); }
};

export const notifReadAll = async (req, res, next) => {
  try {
    await AppNotification.update({ read_at: new Date() }, { where: { user_id: req.user.id, read_at: null } });
    res.json({ message: "Semua ditandai dibaca" });
  } catch (e) { next(e); }
};

export const notifRead = async (req, res, next) => {
  try {
    await AppNotification.update({ read_at: new Date() }, { where: { id: req.params.anid, user_id: req.user.id, read_at: null } });
    res.json({ message: "ok" });
  } catch (e) { next(e); }
};