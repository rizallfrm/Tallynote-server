/* Semua teks balasan asisten WhatsApp. Ubah gaya bahasa cukup dari file ini.
   Format WhatsApp: *tebal*, _miring_, `perintah`, dan "> " untuk kutipan. */

// ubah ke false jika gateway tidak meneruskan voice note
const VOICE = true;

const STATUS = { planned: "📌 Direncanakan", in_progress: "🚧 Sedang berjalan", completed: "✅ Selesai" };
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// karakter format dari pengguna dibuang supaya tidak merusak tampilan pesan
const clean = (s) => String(s ?? "").replace(/[*_~`]/g, "").replace(/\s+/g, " ").trim();
const bold = (s) => `*${clean(s)}*`;
const firstName = (user) => clean(user?.name).split(" ")[0];

const fmtDay = (d, tz) => new Date(d).toLocaleDateString("id-ID", {
  timeZone: tz, weekday: "long", day: "numeric", month: "long", year: "numeric",
});
const fmtShortDay = (d, tz) => new Date(d).toLocaleDateString("id-ID", {
  timeZone: tz, weekday: "short", day: "numeric", month: "short",
});
const fmtTime = (d, tz) => new Date(d).toLocaleTimeString("id-ID", {
  timeZone: tz, hour: "2-digit", minute: "2-digit", timeZoneName: "short",
});

export function relative(d, now = Date.now()) {
  const ms = new Date(d) - now;
  const abs = Math.abs(ms);
  const days = Math.floor(abs / DAY);
  const hours = Math.floor((abs % DAY) / HOUR);
  const mins = Math.max(1, Math.floor((abs % HOUR) / MIN));
  const text = days ? `${days} hari${hours && days < 3 ? ` ${hours} jam` : ""}`
    : hours ? `${hours} jam` : `${mins} menit`;
  return ms >= 0 ? `${text} lagi` : `lewat ${text}`;
}

export const help = () => [
  "🌿 *Asisten Tallynote*",
  VOICE ? "_Ngomong aja, biar Tally yang catat._" : "_Ketik aja, biar Tally yang catat._",
  "",
  "*✍️ MENCATAT*",
  "`/tally`",
  VOICE ? "Nyalakan asisten, lalu kirim voice note atau teks" : "Nyalakan asisten, lalu kirim kegiatanmu",
  "`/tally deploy besok jam 18.00`",
  "Langsung catat dalam satu pesan",
  "",
  "*📋 MENGELOLA*",
  "`/tally list`",
  "Lihat yang belum selesai",
  "`/tally selesai 1`",
  "Tandai nomor 1 dari list selesai",
  "`/tally batal`",
  "Hapus catatan terakhir",
  "`/tally stop`",
  "Matikan asisten",
  "",
  "*💡 CONTOH*",
  "> Saya harus deploy, deadline-nya tanggal 23 jam 18.00",
].join("\n");

export const started = (user, minutes) => [
  `👋 *Halo${firstName(user) ? ` ${firstName(user)}` : ""}, Tally siap mencatat!*`,
  "",
  VOICE ? "🎙️ Kirim voice note atau ketik kegiatanmu, misalnya:" : "✍️ Ketik kegiatanmu, misalnya:",
  "> Besok jam 3 sore harus kirim laporan",
  "",
  `⏳ Aktif ${minutes} menit`,
  "Perintah lain: `/tally help`",
].join("\n");

export const stopped = () => "😴 *Asisten istirahat dulu.*\nKirim `/tally` kalau mau mencatat lagi.";

/* items: [{ activity, category, noTime, url }] | past: [{ title, deadline }] */
export function recorded({ items, past, tz, heard, remindersOff }) {
  const out = [];
  if (items.length) out.push(items.length > 1 ? `✨ *${items.length} kegiatan tercatat!*` : "✨ *Tercatat!*");

  for (const { activity: a, category, noTime, url } of items) {
    out.push("", bold(a.title));
    if (a.deadline_at) {
      out.push(`🗓️ ${fmtDay(a.deadline_at, tz)}`);
      out.push(`⏰ ${fmtTime(a.deadline_at, tz)}${noTime ? " _(jam tidak disebut)_" : ""}`);
      if (a.status !== "completed") out.push(`⏳ ${relative(a.deadline_at)}`);
    } else {
      out.push("🗓️ Tanpa deadline");
    }
    out.push(`🏷️ ${clean(category)}`, STATUS[a.status], `🔗 ${url}`);
  }

  for (const p of past) {
    out.push("", `⚠️ ${bold(p.title)} *tidak dicatat*`,
      `Deadline-nya sudah lewat: ${fmtDay(p.deadline, tz)}, ${fmtTime(p.deadline, tz)}.`,
      "Kirim ulang dengan tanggal lengkap, ya.");
  }

  if (heard) out.push("", "🎙️ _Yang Tally dengar:_", `> ${clean(heard)}`);
  if (remindersOff) out.push("", "🔕 Pengingat WhatsApp masih mati. Nyalakan di Akun → Notifikasi.");
  if (items.length) out.push("", "Ada yang salah? Kirim `/tally batal`");
  return out.join("\n").trim();
}

export const nothingFound = ({ heard, audio }) => [
  `🤔 *Tally belum menemukan kegiatan di ${audio ? "voice note" : "pesan"} itu.*`,
  ...(heard ? ["", "🎙️ _Yang Tally dengar:_", `> ${clean(heard)}`] : []),
  "",
  "Sebutkan kegiatan dan deadline-nya, misalnya:",
  "> Revisi proposal, deadline Jumat jam 5 sore",
].join("\n");

export function list(rows, tz) {
  if (!rows.length) return "🎉 *Semua beres!*\nTidak ada kegiatan pribadi yang belum selesai.";

  const now = Date.now();
  const group = (a) => {
    if (!a.deadline_at) return "📝 *TANPA DEADLINE*";
    const left = new Date(a.deadline_at) - now;
    return left < 0 ? "🚨 *TERLEWAT*" : left <= DAY ? "🔥 *24 JAM KE DEPAN*" : "🗓️ *NANTI*";
  };

  const out = ["📋 *Yang belum selesai*"];
  let last;
  rows.forEach((a, i) => {
    const g = group(a);
    if (g !== last) { out.push("", g); last = g; }
    out.push(`*${i + 1}.* ${clean(a.title)}`);
    if (a.deadline_at)
      out.push(`     _${fmtShortDay(a.deadline_at, tz)}, ${fmtTime(a.deadline_at, tz)} · ${relative(a.deadline_at, now)}_`);
  });
  out.push("", "Sudah beres? Kirim `/tally selesai 1`");
  return out.join("\n");
}

export function done(a, { left, next }) {
  const out = [`🎉 *Mantap, satu selesai!*`, `✅ ${clean(a.title)}`, ""];
  out.push(left ? `Sisa ${left} kegiatan lagi.` : "Semua kegiatanmu sudah beres. Waktunya istirahat ☕");
  if (next) out.push(`Berikutnya: ${bold(next.title)} (${relative(next.deadline_at)})`);
  return out.join("\n");
}

export const alreadyDone = (a) => `👌 ${bold(a.title)} memang sudah selesai.`;
export const badNumber = () => "🔎 *Nomornya tidak ketemu.*\nKirim `/tally list` dulu, lalu `/tally selesai 1` sesuai nomornya.";
export const gone = () => "🔎 *Kegiatan itu sudah tidak ada.*\nKirim `/tally list` untuk daftar terbaru.";

export const undone = (rows) => [
  "🗑️ *Catatan terakhir dihapus*", ...rows.map((a) => `• ${clean(a.title)}`),
].join("\n");
export const nothingToUndo = () => "👌 Tidak ada catatan terakhir yang bisa dibatalkan.";

export const notLinked = (url) => [
  "👋 *Nomor ini belum terhubung ke Tallynote.*", "",
  "Verifikasi dulu di Akun → Notifikasi, lalu kirim `/tally` lagi:", `🔗 ${url}`,
].join("\n");

export const noFile = () => [
  "🎙️ *Voice note-nya tidak sampai ke Tally.*", "",
  "Kirim lewat teks dulu, ya:", "`/tally kirim laporan besok jam 15.00`",
].join("\n");

export const tooMany = () => "🐢 *Pelan-pelan, ya.*\nTerlalu banyak permintaan. Coba lagi beberapa menit lagi.";
export const noCategory = () => "⚠️ Belum ada kategori aktif di Tallynote, jadi kegiatan belum bisa dicatat.";
export const failed = (message) => `⚠️ *Belum berhasil*\n${message}`;
export const crashed = () => "⚠️ *Ada kendala di Tally.*\nCek `/tally list` dulu sebelum mengirim ulang, supaya tidak tercatat dua kali.";