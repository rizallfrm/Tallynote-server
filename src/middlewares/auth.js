import jwt from "jsonwebtoken";
import { authState } from "../utils/token.js";

export const auth = async (req, res, next) => {
  const token = req.headers.authorization?.split(" ")[1];
  if (!token) return res.status(401).json({ message: "Token tidak ada" });

  let p;
  try { p = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] }); }
  catch { return res.status(401).json({ message: "Token tidak valid / kedaluwarsa" }); }

  try {
    const s = await authState(p.id);
    if (!s || (p.tv ?? 0) !== s.v)
      return res.status(401).json({ message: "Sesi berakhir, silakan masuk lagi" });
    req.user = { id: p.id, role: s.role };
    next();
  } catch (e) { next(e); }
};

export const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user?.role) ? next() : res.status(403).json({ message: "Akses ditolak" });