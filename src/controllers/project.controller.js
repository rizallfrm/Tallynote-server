import { QueryTypes } from "sequelize";
import { Activity, Category, Note, Project, sequelize } from "../models/index.js";
import { generateRangeSummaryText } from "../services/gemini.service.js";

const STATUSES = ["active", "paused", "done"];
const own = (req) => Project.findOne({ where: { id: req.params.prid, user_id: req.user.id } });

export const list = async (req, res, next) => {
  try {
    res.json(await sequelize.query(
      `SELECT p.id, p.name, p.description, p.status, p.created_at,
              COUNT(a.id)::int AS total,
              (COUNT(a.id) FILTER (WHERE a.status = 'completed'))::int AS done
         FROM projects p LEFT JOIN activities a ON a.project_id = p.id
        WHERE p.user_id = :uid
        GROUP BY p.id
        ORDER BY (p.status = 'active') DESC, p.updated_at DESC`,
      { replacements: { uid: req.user.id }, type: QueryTypes.SELECT }
    ));
  } catch (e) { next(e); }
};

export const create = async (req, res, next) => {
  try {
    const name = String(req.body.name || "").trim().slice(0, 120);
    if (!name) return res.status(422).json({ message: "Nama proyek wajib diisi" });
    if ((await Project.count({ where: { user_id: req.user.id } })) >= 100)
      return res.status(400).json({ message: "Maksimal 100 proyek" });
    res.status(201).json(await Project.create({
      user_id: req.user.id, name, description: String(req.body.description || "").trim().slice(0, 2000) || null,
    }));
  } catch (e) { next(e); }
};

export const detail = async (req, res, next) => {
  try {
    const project = await own(req);
    if (!project) return res.status(404).json({ message: "Proyek tidak ditemukan" });
    const [activities, notes] = await Promise.all([
      Activity.findAll({
        where: { user_id: req.user.id, project_id: project.id },
        include: [{ model: Category, attributes: ["name"] }],
        order: [["activity_date", "DESC"], ["id", "DESC"]], limit: 300,
      }),
      Note.findAll({ where: { user_id: req.user.id, project_id: project.id }, order: [["note_date", "DESC"], ["id", "DESC"]], limit: 200 }),
    ]);
    res.json({
      project, activities, notes,
      stats: { total: activities.length, done: activities.filter((a) => a.status === "completed").length },
    });
  } catch (e) { next(e); }
};

export const update = async (req, res, next) => {
  try {
    const p = await own(req);
    if (!p) return res.status(404).json({ message: "Proyek tidak ditemukan" });
    const patch = {};
    if (req.body.name !== undefined) {
      const name = String(req.body.name).trim().slice(0, 120);
      if (!name) return res.status(422).json({ message: "Nama proyek wajib diisi" });
      patch.name = name;
    }
    if (req.body.description !== undefined) patch.description = String(req.body.description).trim().slice(0, 2000) || null;
    if (req.body.status !== undefined) {
      if (!STATUSES.includes(req.body.status)) return res.status(422).json({ message: "Status tidak valid" });
      patch.status = req.body.status;
    }
    await p.update(patch);
    res.json(p);
  } catch (e) { next(e); }
};

export const remove = async (req, res, next) => {
  try {
    const p = await own(req);
    if (!p) return res.status(404).json({ message: "Proyek tidak ditemukan" });
    await p.destroy(); // aktivitas dan catatan tetap ada, hanya terlepas dari proyek
    res.json({ message: "Proyek dihapus" });
  } catch (e) { next(e); }
};

// POST /projects/:prid/summary -> ringkasan AI perjalanan proyek (tidak disimpan)
export const summary = async (req, res, next) => {
  try {
    const p = await own(req);
    if (!p) return res.status(404).json({ message: "Proyek tidak ditemukan" });
    const acts = await Activity.findAll({
      where: { user_id: req.user.id, project_id: p.id }, order: [["activity_date", "ASC"], ["id", "ASC"]],
    });
    if (!acts.length) return res.status(404).json({ message: "Belum ada aktivitas di proyek ini" });
    res.json({ summary: await generateRangeSummaryText(acts, `perjalanan proyek “${p.name}”`) });
  } catch (e) { next(e); }
};