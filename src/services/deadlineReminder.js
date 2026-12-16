import { Op } from "sequelize";
import { Activity, Category, ReminderLog, User, UserSetting } from "../models/index.js";
import { buildReminder } from "./reminderMessages.js";
import { emailConfigured, sendEmail } from "./mailer.js";
import { sendWhatsApp, whatsappConfigured } from "./whatsapp.js";
import { enqueueCollabReminders, processOutbox } from "./collabNotifier.js";
import { completeEndedMeetings } from "./collabSync.js";
import { nextLifeJobAt, runLifeJobs } from "./lifeJobs.js";


const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const MAX_ATTEMPTS = 6;
const RETRY_DELAY_MS = 10 * MINUTE;

let running = false;
let collabRunning = false;
const warned = new Set();

// tanggal selalu divalidasi sebelum masuk query, supaya "Invalid date" tidak sampai ke database
function dateAt(ms, label) {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) throw new Error(`Tanggal tidak valid (${label}): ${ms}`);
  return d;
}

const currentStage = (ms) => (ms <= 0 ? "overdue" : ms <= 2 * HOUR ? "2h" : "24h");

async function send(channel, user, msg) {
  if (channel === "email")
    return sendEmail({ to: user.email, subject: msg.subject, text: msg.text, html: msg.html });
  return sendWhatsApp({ to: user.phone, text: msg.text, params: msg.waParams });
}

async function deliver(activity, user, stage, channel) {
  let log, created;
  try {
    [log, created] = await ReminderLog.findOrCreate({
      where: { activity_id: activity.id, stage, channel },
      defaults: { status: "pending", attempts: 0 },
    });
  } catch (e) {
    if (e.name === "SequelizeUniqueConstraintError") return; // proses lain sudah mengambilnya
    throw e;
  }

  if (!created) {
    const sinceUpdate = Date.now() - new Date(log.updated_at).getTime();
    if (log.status === "sent" || log.attempts >= MAX_ATTEMPTS) return;
    if (log.status === "pending" && sinceUpdate < 2 * MINUTE) return;
    if (log.status === "failed" && sinceUpdate < RETRY_DELAY_MS) return;
  }

  await log.update({ status: "pending", attempts: (log.attempts || 0) + 1 });
  try {
    await send(channel, user, buildReminder({ user, activity, stage }));
    await log.update({ status: "sent", error: null });
    console.log(`Reminder ${stage} -> ${channel} (aktivitas #${activity.id}) terkirim`);
  } catch (e) {
    await log.update({ status: "failed", error: String(e.message).slice(0, 500) });
    console.error(`Reminder ${stage} -> ${channel} (aktivitas #${activity.id}) gagal:`, e.message);
  }
}

export async function runReminderCheck() {
  if (running) return;
  running = true;
  try {
    const now = Date.now();
    const from = dateAt(now - 24 * HOUR, "batas bawah");
    const to = dateAt(now + 24 * HOUR, "batas atas");

    const activities = await Activity.findAll({
      where: {
        status: { [Op.ne]: "completed" },
        workspace_task_id: null,      // aktivitas dari Together diingatkan oleh sistem Together
        workspace_meeting_id: null,
        deadline_at: { [Op.between]: [from, to] },
      },
      include: [
        Category,
        {
          model: User,
          attributes: ["id", "name", "email", "phone", "timezone", "email_verified_at", "phone_verified_at"],
          include: [{ model: UserSetting }],
        },
      ],
    });

    for (const a of activities) {
      try {
        const user = a.User;
        if (!user) continue;

        const deadline = new Date(a.deadline_at).getTime();
        if (!Number.isFinite(deadline)) {
          console.error(`Reminder aktivitas #${a.id} dilewati: deadline tidak valid (${a.deadline_at})`);
          continue;
        }
        const stage = currentStage(deadline - now);
        const prefs = user.UserSetting;

        const channels = [];
        const skip = [];

        // email
        if (prefs?.notify_email === false) skip.push("email dimatikan");
        else if (!user.email_verified_at) skip.push("email belum terverifikasi");
        else if (!emailConfigured()) skip.push("SMTP belum dikonfigurasi");
        else channels.push("email");

        // whatsapp
        if (!prefs?.notify_whatsapp) skip.push("WhatsApp dimatikan");
        else if (!user.phone) skip.push("nomor WhatsApp kosong");
        else if (!user.phone_verified_at) skip.push("nomor WhatsApp belum terverifikasi");
        else if (!whatsappConfigured()) skip.push("WhatsApp belum dikonfigurasi");
        else channels.push("whatsapp");

        const key = `${a.id}:${skip.join()}`;
        if (skip.length && !warned.has(key)) {
          warned.add(key);
          console.log(`Reminder aktivitas #${a.id}: saluran dilewati (${skip.join(", ")})`);
        }

        for (const ch of channels) await deliver(a, user, stage, ch);
      } catch (e) {
        // satu aktivitas bermasalah tidak menghentikan pengingat milik orang lain
        console.error(`Reminder aktivitas #${a.id} error:`, e.name, e.message, "\nSQL:", e.sql || "(tidak ada)");
      }
    }
  } catch (e) {
    console.error(
      "Scheduler error:", e.name, e.message,
      "\nSQL:", e.sql || e.parent?.query || "(tidak ada)",
      "\n", String(e.stack || "").split("\n").slice(0, 4).join("\n")
    );
  } finally {
    running = false;
  }
}

async function collabCycle() {
  if (collabRunning) return;
  collabRunning = true;
  try {
    await enqueueCollabReminders();
    await completeEndedMeetings();
    await processOutbox();
    await runLifeJobs();

  } catch (e) {
    console.error("Collab scheduler error:", e.name, e.message || "(tanpa pesan)", e.sql || "");
  } finally {
    collabRunning = false;
  }
}

export function startScheduler() {
  if (process.env.ENABLE_SCHEDULER === "false") return console.log("Scheduler pengingat dimatikan");
  const every = Math.max(15, Number(process.env.REMINDER_TICK_SECONDS) || 300) * 1000;
  console.log(`Scheduler pengingat aktif (cek tiap ${every / 1000} detik)`);
  const tick = () => { runReminderCheck(); collabCycle(); };
  setTimeout(tick, 5000);
  setInterval(tick, every);
}