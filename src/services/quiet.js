export const TZ = process.env.APP_TZ || "Asia/Jakarta";

export const okTz = (tz) => {
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return tz || TZ; } catch { return TZ; }
};
export const localDay = (tz, d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: tz });
export const localMin = (tz, d = new Date()) => {
  const [h, m] = d.toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false })
    .split(":").map(Number);
  return (h % 24) * 60 + m;
};
export const toMin = (t) => {
  const [h, m] = String(t || "00:00").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

// jika sekarang masuk jam tenang, kembalikan waktu berakhirnya; jika tidak, null
export function quietUntil(s, tz) {
  if (!s?.quiet_enabled) return null;
  const start = toMin(s.quiet_start), end = toMin(s.quiet_end);
  if (start === end) return null;
  const now = localMin(tz);
  const inside = start < end ? now >= start && now < end : now >= start || now < end;
  if (!inside) return null;
  const delta = (end - now + 1440) % 1440 || 1440;
  return new Date(Date.now() + delta * 60000);
}