import { Router } from "express";
import { auth } from "../middlewares/auth.js";
import { collabLimiter, aiLimiter, otpLimiter } from "../middlewares/rateLimit.js";
import * as Ac from "../controllers/account.controller.js";
import * as N from "../controllers/note.controller.js";
import * as P from "../controllers/project.controller.js";
import * as L from "../controllers/life.controller.js";

const r = Router();
["nid", "prid", "anid"].forEach((p) =>
  r.param(p, (req, res, next, v) => (/^\d{1,15}$/.test(v) ? next() : res.status(404).json({ message: "Tidak ditemukan" })))
);

// akun
r.post("/auth/forgot", otpLimiter, Ac.forgotPassword);
r.post("/auth/reset", otpLimiter, Ac.resetPassword);
r.post("/auth/email/change", auth, otpLimiter, Ac.requestEmailChange);
r.post("/auth/email/confirm", auth, otpLimiter, Ac.confirmEmailChange);
r.post("/auth/logout-all", auth, Ac.logoutAll);
r.delete("/auth/account", auth, otpLimiter, Ac.deleteAccount);

// catatan
r.get("/notes", auth, N.list);
r.post("/notes", auth, collabLimiter, N.create);
r.put("/notes/:nid", auth, N.update);
r.delete("/notes/:nid", auth, N.remove);
r.post("/notes/:nid/convert", auth, collabLimiter, N.convert);

// proyek
r.get("/projects", auth, P.list);
r.post("/projects", auth, collabLimiter, P.create);
r.get("/projects/:prid", auth, P.detail);
r.put("/projects/:prid", auth, P.update);
r.delete("/projects/:prid", auth, P.remove);
r.post("/projects/:prid/summary", auth, aiLimiter, P.summary);

// memory, suasana hati, notifikasi
r.get("/memory", auth, L.memory);
r.get("/mood", auth, L.moodList);
r.put("/mood", auth, L.moodSet);
r.get("/app-notifications", auth, L.notifList);
r.get("/app-notifications/count", auth, L.notifCount);
r.post("/app-notifications/read-all", auth, L.notifReadAll);
r.post("/app-notifications/:anid/read", auth, L.notifRead);

export default r;