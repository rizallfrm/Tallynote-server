import crypto from "crypto";
import { enqueueInbound, recordFromApp } from "../services/waAssistant.js";
import { readAudio } from "../services/waMedia.js";
import { normalizePhone } from "../utils/phone.js";

const MIN_SECRET = 24;
const secret = () => process.env.WA_WEBHOOK_SECRET || "";
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest();

// asisten hanya mendukung Fonnte: balasan bebas lewat Cloud API butuh alur berbeda
const enabled = () =>
  (process.env.WA_PROVIDER || "").toLowerCase() === "fonnte" &&
  !!process.env.FONNTE_TOKEN && secret().length >= MIN_SECRET;

export const verifySecret = (req, res, next) =>
  enabled() && crypto.timingSafeEqual(sha(req.params.secret), sha(secret()))
    ? next()
    : res.status(404).json({ message: "Route tidak ditemukan" });

export const info = (req, res) =>
  res.json({ enabled: enabled(), number: normalizePhone(process.env.WA_BOT_NUMBER) || null });

export const voice = async (req, res, next) => {
  try {
    const audio = readAudio(req.body, req.headers["content-type"]);
    res.status(201).json(await recordFromApp(req.user.id, audio, { notify: enabled() }));
  } catch (e) { next(e); }
};

// Dijawab langsung supaya Fonnte tidak menunggu AI; pemrosesan berjalan di belakang
export const fonnte = (req, res) => {
  res.json({ ok: true });
  enqueueInbound(req.body || {});
};