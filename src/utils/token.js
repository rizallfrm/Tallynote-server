import jwt from "jsonwebtoken";
import { User } from "../models/index.js";

const cache = new Map(); // id -> { state, at }
const TTL = 30 * 1000;

export const signToken = (u) =>
  jwt.sign({ id: u.id, role: u.role, tv: u.token_version || 0 }, process.env.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: process.env.JWT_EXPIRES_IN || "7d",
  });

// { v, role } atau null jika user sudah tidak ada
export async function authState(id) {
  const k = String(id);
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < TTL) return hit.state;
  const u = await User.findByPk(id, { attributes: ["id", "role", "token_version"] });
  const state = u ? { v: u.token_version || 0, role: u.role } : null;
  if (cache.size > 5000) cache.clear();
  cache.set(k, { state, at: Date.now() });
  return state;
}

export const forgetAuthState = (id) => cache.delete(String(id));

export async function bumpTokenVersion(user) {
  await user.update({ token_version: (user.token_version || 0) + 1 });
  forgetAuthState(user.id);
}