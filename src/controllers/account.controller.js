import bcrypt from "bcryptjs";
import { User, Workspace, WorkspaceMember } from "../models/index.js";
import { checkCode, issueCode } from "../services/securityOtp.js";
import { emailConfigured } from "../services/mailer.js";
import { removeWorkspaceActivities } from "../services/collabSync.js";
import { bumpTokenVersion, forgetAuthState, signToken } from "../utils/token.js";
import { publicUser } from "./auth.controller.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const norm = (e) => String(e || "").trim().toLowerCase();
const goodPw = (p) => typeof p === "string" && p.length >= 6 && p.length <= 100;

// POST /auth/forgot { email }: respons selalu sama agar email terdaftar tidak bisa ditebak
export const forgotPassword = async (req, res, next) => {
  try {
    const generic = { message: "Jika email terdaftar, kode reset sudah dikirim." };
    const email = norm(req.body.email);
    if (!EMAIL_RE.test(email)) return res.json(generic);
    const user = await User.findOne({ where: { email } });
    if (user && emailConfigured()) {
      try { await issueCode(user, "password_reset"); }
      catch (e) { if (e.status !== 429) console.error("Kirim kode reset gagal:", e.message); }
    }
    res.json(generic);
  } catch (e) { next(e); }
};

// POST /auth/reset { email, code, new_password }
export const resetPassword = async (req, res, next) => {
  try {
    const user = await User.findOne({ where: { email: norm(req.body.email) } });
    if (!user) return res.status(400).json({ message: "Kode salah atau kedaluwarsa" });
    if (!goodPw(req.body.new_password)) return res.status(422).json({ message: "Password baru minimal 6 karakter" });

    const r = await checkCode(user, "password_reset", req.body.code);
    if (!r.ok) return res.status(400).json({ message: r.message });

    await user.update({
      password_hash: await bcrypt.hash(req.body.new_password, 10),
      email_verified_at: user.email_verified_at || new Date(), // pemilik email terbukti lewat kode
    });
    await bumpTokenVersion(user); // semua sesi lama berakhir
    res.json({ message: "Password diperbarui. Silakan masuk dengan password baru." });
  } catch (e) { next(e); }
};

// POST /auth/email/change { new_email, password? }
export const requestEmailChange = async (req, res, next) => {
  try {
    const user = await User.findByPk(req.user.id);
    const email = norm(req.body.new_email);
    if (!EMAIL_RE.test(email)) return res.status(422).json({ message: "Email tidak valid" });
    if (email === user.email) return res.status(400).json({ message: "Itu sudah menjadi emailmu" });
    if (user.password_hash && !(await bcrypt.compare(String(req.body.password || ""), user.password_hash)))
      return res.status(400).json({ message: "Password salah" });
    if (await User.findOne({ where: { email } })) return res.status(409).json({ message: "Email sudah dipakai akun lain" });
    if (!emailConfigured()) return res.status(500).json({ message: "Email server belum dikonfigurasi" });

    try { await issueCode(user, "email_change", email); }
    catch (e) {
      if (e.status === 429) return res.status(429).json({ message: e.message });
      console.error("Kirim kode ganti email gagal:", e.message);
      return res.status(502).json({ message: "Gagal mengirim kode. Coba lagi nanti." });
    }
    res.json({ message: `Kode dikirim ke ${email}` });
  } catch (e) { next(e); }
};

// POST /auth/email/confirm { code }
export const confirmEmailChange = async (req, res, next) => {
  try {
    const user = await User.findByPk(req.user.id);
    const r = await checkCode(user, "email_change", req.body.code);
    if (!r.ok) return res.status(400).json({ message: r.message });
    if (await User.findOne({ where: { email: r.target } })) return res.status(409).json({ message: "Email sudah dipakai akun lain" });

    await user.update({ email: r.target, email_verified_at: new Date() });
    await bumpTokenVersion(user);
    res.json({ token: signToken(user), user: publicUser(user) });
  } catch (e) { next(e); }
};

// POST /auth/logout-all: perangkat lain keluar, perangkat ini mendapat token baru
export const logoutAll = async (req, res, next) => {
  try {
    const user = await User.findByPk(req.user.id);
    await bumpTokenVersion(user);
    res.json({ token: signToken(user), user: publicUser(user) });
  } catch (e) { next(e); }
};

// DELETE /auth/account { confirm: "HAPUS", password? }
export const deleteAccount = async (req, res, next) => {
  try {
    const user = await User.findByPk(req.user.id);
    if (String(req.body.confirm || "").trim().toUpperCase() !== "HAPUS")
      return res.status(422).json({ message: "Ketik HAPUS untuk mengonfirmasi" });
    if (user.password_hash && !(await bcrypt.compare(String(req.body.password || ""), user.password_hash)))
      return res.status(400).json({ message: "Password salah" });

    const owned = await WorkspaceMember.findAll({ where: { user_id: user.id, role: "owner" }, include: [Workspace] });
    const blocking = [];
    for (const m of owned)
      if ((await WorkspaceMember.count({ where: { workspace_id: m.workspace_id } })) > 1) blocking.push(m.Workspace?.name);
    if (blocking.length)
      return res.status(409).json({
        message: `Kamu masih pemilik ruang: ${blocking.join(", ")}. Pindahkan kepemilikan atau hapus ruang itu dulu.`,
      });

    for (const m of owned) { // ruang yang hanya berisi kamu ikut dihapus
      await removeWorkspaceActivities(m.workspace_id).catch(() => {});
      await Workspace.destroy({ where: { id: m.workspace_id } });
    }
    await User.destroy({ where: { id: user.id } }); // aktivitas, catatan, pengaturan, dll terhapus lewat CASCADE
    forgetAuthState(user.id);
    res.json({ message: "Akun dihapus" });
  } catch (e) { next(e); }
};