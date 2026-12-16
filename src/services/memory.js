import { Op } from "sequelize";
import { Activity, Category, Note } from "../models/index.js";

const pad = (n) => String(n).padStart(2, "0");

// mundur N bulan atau tahun, tanggal disesuaikan jika bulan tujuan lebih pendek
function back(dateStr, { years = 0, months = 0 }) {
  const [y, m, d] = dateStr.split("-").map(Number);
  let ty = y - years;
  let tm = m - 1 - months;
  ty += Math.floor(tm / 12);
  tm = ((tm % 12) + 12) % 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return `${ty}-${pad(tm + 1)}-${pad(Math.min(d, last))}`;
}

const SPANS = [
  ["1 bulan lalu", { months: 1 }], ["3 bulan lalu", { months: 3 }], ["6 bulan lalu", { months: 6 }],
  ...[1, 2, 3, 4, 5].map((y) => [`${y} tahun lalu`, { years: y }]),
];

export async function memoryFor(userId, today) {
  const targets = SPANS.map(([label, o]) => ({ label, date: back(today, o) }));
  const dates = [...new Set(targets.map((t) => t.date))];

  const [acts, notes] = await Promise.all([
    Activity.findAll({
      where: { user_id: userId, activity_date: { [Op.in]: dates } },
      include: [{ model: Category, attributes: ["name"] }], order: [["id", "ASC"]],
    }),
    Note.findAll({
      where: { user_id: userId, note_date: { [Op.in]: dates }, kind: { [Op.in]: ["idea", "thought", "quote", "dream", "decision"] } },
      order: [["id", "ASC"]],
    }),
  ]);

  return targets
    .map((t) => ({
      label: t.label, date: t.date,
      activities: acts.filter((a) => a.activity_date === t.date),
      notes: notes.filter((n) => n.note_date === t.date),
    }))
    .filter((g) => g.activities.length || g.notes.length);
}