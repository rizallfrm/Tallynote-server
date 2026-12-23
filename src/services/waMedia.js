const MAX_BYTES = 10 * 1024 * 1024; // batas total permintaan inline Gemini 20 MB, base64 menambah sepertiga
const MIME = {
  ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", mp3: "audio/mp3", mpeg: "audio/mp3", mpga: "audio/mp3",
  m4a: "audio/m4a", aac: "audio/aac", wav: "audio/wav", webm: "audio/webm", flac: "audio/flac",
};

export class MediaError extends Error {
  constructor(message, status = 400) { super(message); this.name = "MediaError"; this.status = status; }
}

function mimeOf(extension, filename, header, buf) {
  if (buf.subarray(0, 4).toString("latin1") === "OggS") return "audio/ogg"; // format voice note WhatsApp
  const ext = String(extension || filename?.split(".").pop() || "").toLowerCase().replace(/^\./, "");
  if (MIME[ext]) return MIME[ext];
  const type = String(header || "").split(";")[0].trim().toLowerCase();
  if (type === "audio/mpeg") return "audio/mp3";
  if (["audio/mp4", "audio/x-m4a"].includes(type)) return "audio/m4a";
  return Object.values(MIME).includes(type) ? type : null;
}

// rekaman yang dikirim langsung dari aplikasi
export function readAudio(buf, contentType) {
  const mimeType = Buffer.isBuffer(buf) && buf.length ? mimeOf(null, null, contentType, buf) : null;
  if (!mimeType) throw new MediaError("Rekaman kosong atau formatnya belum didukung. Coba rekam lagi.");
  return { data: buf.toString("base64"), mimeType };
}

export async function fetchAudio({ url, extension, filename }) {
  if (!/^https:\/\//i.test(url)) throw new MediaError("Tautan voice note tidak valid.");

  const chunks = [];
  let size = 0;
  let type;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    type = res.headers.get("content-type");
    for await (const c of res.body) {
      size += c.length;
      if (size > MAX_BYTES) throw new MediaError("Voice note terlalu besar (maksimal 10 MB). Kirim yang lebih pendek.");
      chunks.push(c);
    }
  } catch (e) {
    if (e instanceof MediaError) throw e;
    console.error("Unduh voice note gagal:", e.message);
    throw new MediaError("Voice note gagal diunduh. Coba kirim lagi.");
  }

  const buf = Buffer.concat(chunks);
  const mimeType = buf.length ? mimeOf(extension, filename, type, buf) : null;
  if (!mimeType) throw new MediaError("File itu bukan audio yang didukung. Kirim voice note atau teks.");
  return { data: buf.toString("base64"), mimeType };
}