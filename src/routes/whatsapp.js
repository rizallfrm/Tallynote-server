import { Router, raw, urlencoded } from "express";
import { auth } from "../middlewares/auth.js";
import { aiLimiter } from "../middlewares/rateLimit.js";
import * as Wa from "../controllers/whatsapp.controller.js";

const r = Router();

r.get("/whatsapp/assistant", auth, Wa.info);

// rekaman suara dari halaman /rekam, dikirim sebagai isi permintaan (bukan form)
const audioBody = raw({ type: (req) => /^audio\//i.test(req.headers["content-type"] || ""), limit: "10mb" });
r.post("/whatsapp/voice", auth, aiLimiter, audioBody, Wa.voice);

// dipanggil Fonnte, bukan oleh aplikasi: diamankan dengan kunci rahasia di URL
r.get("/webhooks/fonnte/:secret", Wa.verifySecret, (req, res) => res.json({ ok: true }));
r.post("/webhooks/fonnte/:secret", Wa.verifySecret, urlencoded({ extended: false, limit: "100kb" }), Wa.fonnte);

export default r;