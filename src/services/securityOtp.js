import crypto from "crypto";
import bcrypt from "bcryptjs";
import { SecurityOtp } from "../models/index.js";
import { sendEmail } from "./mailer.js";

const TTL_MIN = 10, MAX_ATTEMPTS = 5, RESEND_SECONDS = 60;
const COPY = {
  password_reset: ["Kode reset password Tallynote", "Gunakan kode ini untuk membuat password baru."],
  email_change: ["Kode verifikasi email baru Tallynote", "Gunakan kode ini untuk mengonfirmasi email barumu."],
};

export async function issueCode(user, purpose, target = null) {
  const last = await SecurityOtp.findOne({ where: { user_id: user.id, purpose }, order: [["id", "DESC"]] });
  if (last && Date.now() - new Date(last.created_at) < RESEND_SECONDS * 1000) {
    const e = new Error("Tunggu sebentar sebelum meminta kode baru");
    e.status = 429;
    throw e;
  }
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  await SecurityOtp.destroy({ where: { user_id: user.id, purpose } });
  await SecurityOtp.create({
    user_id: user.id, purpose, target,
    code_hash: await bcrypt.hash(code, 8),
    expires_at: new Date(Date.now() + TTL_MIN * 60 * 1000),
  });

  const [subject, line] = COPY[purpose];
  await sendEmail({
    to: target || user.email,
    subject: `${subject}: ${code}`,
    text: `${line}\n\nKode: ${code}\nBerlaku ${TTL_MIN} menit. Jika bukan kamu yang memintanya, abaikan email ini.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:420px;margin:auto;color:#2b2723">
      <p>${line}</p>
      <p style="font-size:32px;letter-spacing:8px;font-weight:bold;background:#f7f2eb;padding:14px;text-align:center;border-radius:12px">${code}</p>
      <p style="font-size:13px;color:#777">Berlaku ${TTL_MIN} menit. Jika bukan kamu yang memintanya, abaikan email ini.</p></div>`,
  });
}

export async function checkCode(user, purpose, code) {
  const row = await SecurityOtp.findOne({ where: { user_id: user.id, purpose }, order: [["id", "DESC"]] });
  if (!row) return { ok: false, message: "Kode belum diminta. Minta kode baru." };
  if (row.expires_at < new Date()) return { ok: false, message: "Kode kedaluwarsa. Minta kode baru." };
  if (row.attempts >= MAX_ATTEMPTS) return { ok: false, message: "Terlalu banyak percobaan. Minta kode baru." };

  await row.update({ attempts: row.attempts + 1 });
  if (!(await bcrypt.compare(String(code || "").trim(), row.code_hash))) return { ok: false, message: "Kode salah" };

  await SecurityOtp.destroy({ where: { user_id: user.id, purpose } });
  return { ok: true, target: row.target };
}