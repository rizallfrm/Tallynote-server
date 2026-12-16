import { UserSetting } from "../models/index.js";

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const BOOLS = [
  "reminder_enabled", "notify_email", "notify_whatsapp", "quiet_enabled", "briefing_enabled",
  "collab_notify_task", "collab_notify_deadline", "collab_notify_meeting", "collab_notify_update",
];
const TIMES = ["quiet_start", "quiet_end", "briefing_time"];

const getOrCreate = async (userId) => (await UserSetting.findOrCreate({ where: { user_id: userId } }))[0];

export const get = async (req, res, next) => {
  try { res.json(await getOrCreate(req.user.id)); } catch (e) { next(e); }
};

export const update = async (req, res, next) => {
  try {
    const s = await getOrCreate(req.user.id);
    const b = req.body;
    const data = {};
    for (const k of BOOLS) if (b[k] !== undefined) data[k] = !!b[k];
    for (const k of TIMES)
      if (b[k] !== undefined) {
        if (!TIME_RE.test(b[k])) return res.status(422).json({ message: "Format jam tidak valid" });
        data[k] = b[k];
      }
    if (b.reminder_time !== undefined) data.reminder_time = b.reminder_time || null;
    if (b.language) data.language = b.language;
    await s.update(data);
    res.json(s);
  } catch (e) { next(e); }
};