import { Router, urlencoded } from "express";
import { auth } from "../middlewares/auth.js";
import * as Wa from "../controllers/whatsapp.controller.js";

const r = Router();

r.get("/whatsapp/assistant", auth, Wa.info);

// dipanggil Fonnte, bukan oleh aplikasi: diamankan dengan kunci rahasia di URL
r.get("/webhooks/fonnte/:secret", Wa.verifySecret, (req, res) => res.json({ ok: true }));
r.post("/webhooks/fonnte/:secret", Wa.verifySecret, urlencoded({ extended: false, limit: "100kb" }), Wa.fonnte);

export default r;