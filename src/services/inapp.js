import { AppNotification } from "../models/index.js";

// memecah teks pesan WhatsApp menjadi judul, isi, dan tautan internal
export function splitText(text) {
  const lines = String(text || "").split("\n").map((s) => s.trim()).filter(Boolean);
  const title = (lines[0] || "Pemberitahuan").replace(/\*/g, "").slice(0, 200);
  let path = null;
  const last = lines[lines.length - 1] || "";
  if (/^https?:\/\//.test(last)) {
    try { const u = new URL(last); path = u.pathname + u.search; } catch { /* abaikan */ }
    lines.pop();
  }
  const body = lines.slice(1).join(" · ").replace(/\*/g, "").slice(0, 600);
  return { title, body, link: path };
}

// mengembalikan true jika notifikasi baru dibuat (false jika sudah ada atau gagal)
export async function pushInApp(userId, { type = "info", title, body = "", link = null, key = null }) {
  try {
    const data = { type, title: String(title).slice(0, 200), body: String(body).slice(0, 1000), link };
    if (key) {
      const [, created] = await AppNotification.findOrCreate({ where: { user_id: userId, event_key: key }, defaults: data });
      return created;
    }
    await AppNotification.create({ user_id: userId, ...data });
    return true;
  } catch (e) {
    console.error("pushInApp gagal:", e.message);
    return false;
  }
}