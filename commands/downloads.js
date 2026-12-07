import { Buffer } from "node:buffer";
import {
  requestExternalJson,
  safeFileName,
  unicodeBox,
  validateHttpsUrl
} from "../lib/api-client.js";

const AIO_FILE_API = "https://api.zukoxmd.my.id/api/v1/aio/file";

const PLATFORM_HOSTS = Object.freeze({
  fb: ["facebook.com", "fb.com", "fb.watch"],
  twitter: ["x.com", "twitter.com", "t.co"],
  instagram: ["instagram.com", "instagr.am"],
  ytmp4: ["youtube.com", "youtu.be"],
  tiktok: ["tiktok.com", "vm.tiktok.com", "vt.tiktok.com"]
});

function requirePlatformUrl(ctx, label, allowedHosts, input = ctx.args) {
  const raw = String(input || "").trim().split(/\s+/)[0];
  if (!raw) throw new Error("Usage: " + ctx.config.prefix + ctx.commandName + " https://...");
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Enter a valid " + label + " link.");
  }
  const host = url.hostname.toLowerCase();
  const allowed = allowedHosts.some(suffix => host === suffix || host.endsWith("." + suffix));
  if (url.protocol !== "https:" || url.username || url.password || !allowed) {
    throw new Error("That is not a supported public " + label + " URL.");
  }
  return url.toString();
}

function responseData(payload) {
  return payload?.data?.data || payload?.data || payload?.result || payload || {};
}

function safeMediaUrl(value, label = "media") {
  try {
    return validateHttpsUrl(value, label);
  } catch {
    return "";
  }
}

function chooseMedia(data) {
  const medias = Array.isArray(data?.medias) ? data.medias :
    Array.isArray(data?.media) ? data.media : [];
  const bestIndex = Number(data?.best?.index);
  const bestMatch = Number.isInteger(bestIndex)
    ? medias.find(item => Number(item?.index) === bestIndex)
    : null;
  const candidates = [bestMatch, data?.best, ...medias, data];
  for (const item of candidates) {
    if (!item || typeof item !== "object") continue;
    const url = [item.url, item.directUrl, item.downloadUrl, item.proxyUrl]
      .map(value => safeMediaUrl(value))
      .find(Boolean);
    if (url) return { item, url };
  }
  return null;
}

function extensionOf(item, url) {
  const declared = String(item?.extension || item?.ext || "").toLowerCase().replace(/^\./, "");
  if (/^[a-z0-9]{2,8}$/.test(declared)) return declared;
  try {
    return new URL(url).pathname.match(/\.([a-z0-9]{2,8})$/i)?.[1]?.toLowerCase() || "";
  } catch {
    return "";
  }
}

function mediaKind(item, extension, fallbackKind = "document") {
  const type = String(item?.type || item?.mimeType || item?.mime || "").toLowerCase();
  if (item?.isImage || type.includes("image") || ["jpg", "jpeg", "png", "webp", "gif"].includes(extension)) return "image";
  if (item?.isAudio || type.includes("audio") || ["mp3", "m4a", "aac", "ogg", "opus", "wav", "flac"].includes(extension)) return "audio";
  if (item?.isVideo || type.includes("video") || ["mp4", "m4v", "mov", "webm", "mkv", "3gp"].includes(extension)) return "video";
  return fallbackKind;
}

export function readMp4DurationSeconds(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 16) return 0;
  const readBox = (start, limit) => {
    if (start + 8 > limit) return null;
    let size = bytes.readUInt32BE(start);
    const type = bytes.toString("ascii", start + 4, start + 8);
    let headerSize = 8;
    if (size === 1) {
      if (start + 16 > limit) return null;
      const largeSize = bytes.readBigUInt64BE(start + 8);
      if (largeSize > BigInt(Number.MAX_SAFE_INTEGER)) return null;
      size = Number(largeSize);
      headerSize = 16;
    } else if (size === 0) {
      size = limit - start;
    }
    if (size < headerSize || start + size > limit) return null;
    return { start, size, type, headerSize, payload: start + headerSize, end: start + size };
  };

  let offset = 0;
  while (offset + 8 <= bytes.length) {
    const box = readBox(offset, bytes.length);
    if (!box) return 0;
    if (box.type === "moov") {
      let childOffset = box.payload;
      while (childOffset + 8 <= box.end) {
        const child = readBox(childOffset, box.end);
        if (!child) break;
        if (child.type === "mvhd") {
          const version = bytes[child.payload];
          let timescale;
          let duration;
          if (version === 0 && child.payload + 20 <= child.end) {
            timescale = bytes.readUInt32BE(child.payload + 12);
            duration = bytes.readUInt32BE(child.payload + 16);
          } else if (version === 1 && child.payload + 32 <= child.end) {
            timescale = bytes.readUInt32BE(child.payload + 20);
            const rawDuration = bytes.readBigUInt64BE(child.payload + 24);
            if (rawDuration > BigInt(Number.MAX_SAFE_INTEGER)) return 0;
            duration = Number(rawDuration);
          } else {
            return 0;
          }
          if (!timescale || !duration || duration === 0xffffffff) return 0;
          const seconds = duration / timescale;
          return Number.isFinite(seconds) && seconds > 0 && seconds < 24 * 60 * 60 ? seconds : 0;
        }
        childOffset = child.end;
      }
      return 0;
    }
    offset = box.end;
  }
  return 0;
}

async function fetchMediaFile(url, expectedKind = "document", options = {}) {
  let response;
  try {
    response = await fetch(url, {
      headers: { accept: "video/mp4,video/*,audio/*,image/*,application/octet-stream;q=0.9,*/*;q=0.5" },
      signal: AbortSignal.timeout(90000),
      redirect: "follow"
    });
  } catch {
    throw new Error("Could not retrieve the actual media file from the provider.");
  }

  if (!response.ok) throw new Error("The media provider returned HTTP " + response.status + ".");
  const declaredLength = Number(response.headers.get("content-length") || 0);
  if (declaredLength > 64 * 1024 * 1024) {
    throw new Error("The media file is larger than the bot's 64 MB download limit.");
  }

  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length) throw new Error("The provider returned an empty media file.");
  if (bytes.length > 64 * 1024 * 1024) {
    throw new Error("The media file is larger than the bot's 64 MB download limit.");
  }

  const type = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const is = (offset, signature) => signature.every((value, index) => bytes[offset + index] === value);
  const mp4 = bytes.length > 12 && bytes.toString("ascii", 4, 8) === "ftyp";
  const wav = bytes.length > 12 && bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WAVE";
  const aac = bytes.length > 2 && bytes[0] === 0xff &&
    (bytes[1] === 0xf1 || bytes[1] === 0xf9);
  const webm = is(0, [0x1a, 0x45, 0xdf, 0xa3]);
  const mp3 = bytes.toString("ascii", 0, 3) === "ID3" ||
    (bytes.length > 1 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
  const ogg = is(0, [0x4f, 0x67, 0x67, 0x53]);
  const flac = bytes.toString("ascii", 0, 4) === "fLaC";
  const jpeg = is(0, [0xff, 0xd8, 0xff]);
  const png = is(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const webp = bytes.length > 12 && bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP";

  if (mp4 && (expectedKind === "audio" || type.startsWith("audio/"))) {
    return { buffer: bytes, mimetype: "audio/mp4", extension: "m4a", kind: "audio" };
  }
  if (mp4) {
    const durationSeconds = readMp4DurationSeconds(bytes);
    if (expectedKind === "video" && !durationSeconds && !options.allowMissingMp4Duration) {
      throw new Error("The MP4 is missing valid duration metadata.");
    }
    return { buffer: bytes, mimetype: "video/mp4", extension: "mp4", kind: "video", durationSeconds };
  }
  if (webm && (expectedKind === "audio" || type.startsWith("audio/"))) {
    return { buffer: bytes, mimetype: "audio/webm", extension: "webm", kind: "audio" };
  }
  if (webm) return { buffer: bytes, mimetype: "video/webm", extension: "webm", kind: "video" };
  if (aac) return { buffer: bytes, mimetype: "audio/aac", extension: "aac", kind: "audio" };
  if (mp3) return { buffer: bytes, mimetype: "audio/mpeg", extension: "mp3", kind: "audio" };
  if (ogg) return { buffer: bytes, mimetype: "audio/ogg", extension: "ogg", kind: "audio" };
  if (flac) return { buffer: bytes, mimetype: "audio/flac", extension: "flac", kind: "audio" };
  if (wav) return { buffer: bytes, mimetype: "audio/wav", extension: "wav", kind: "audio" };
  if (type.startsWith("audio/")) {
    const audioExtensions = {
      "audio/mpeg": ["mp3", "audio/mpeg"],
      "audio/mp3": ["mp3", "audio/mpeg"],
      "audio/mp4": ["m4a", "audio/mp4"],
      "audio/aac": ["aac", "audio/aac"],
      "audio/ogg": ["ogg", "audio/ogg"],
      "audio/opus": ["opus", "audio/opus"],
      "audio/flac": ["flac", "audio/flac"],
      "audio/wav": ["wav", "audio/wav"],
      "audio/webm": ["webm", "audio/webm"]
    };
    const [extension, mimetype] = audioExtensions[type] || ["bin", type];
    return { buffer: bytes, mimetype, extension, kind: "audio" };
  }
  if (jpeg) return { buffer: bytes, mimetype: "image/jpeg", extension: "jpg", kind: "image" };
  if (png) return { buffer: bytes, mimetype: "image/png", extension: "png", kind: "image" };
  if (webp) return { buffer: bytes, mimetype: "image/webp", extension: "webp", kind: "image" };

  if (type.includes("text/html") || type.includes("application/json") ||
      bytes.toString("utf8", 0, Math.min(bytes.length, 120)).trimStart().startsWith("<")) {
    throw new Error("The provider returned a webpage or API response instead of the actual video. Try another link.");
  }
  throw new Error("The provider returned an unsupported or damaged media file. No broken attachment was sent.");
}

async function sendDownloadedMedia(ctx, url, title, item = {}, fallbackKind = "document", preparedMedia = null) {
  const cleanTitle = String(title || "Toluwalase-XMD download").replace(/[\r\n*_\x60~]/g, " ").trim().slice(0, 150);
  const caption = unicodeBox("📥 DOWNLOAD READY", [
    "✅ *" + cleanTitle + "*",
    item.quality ? "✨ Quality: " + String(item.quality).slice(0, 50) : "",
    item.size ? "📦 Size: " + String(item.size).slice(0, 50) : "",
    item.durationWarning ? "⚠️ This source did not provide duration metadata." : ""
  ].filter(Boolean).join("\n"), { footer: true });

  const media = preparedMedia || await fetchMediaFile(url, fallbackKind);
  if (fallbackKind === "video" && media.kind !== "video") {
    throw new Error("The provider returned audio instead of a video. No incorrect attachment was sent.");
  }
  if (fallbackKind === "audio" && media.kind !== "audio") {
    throw new Error("The provider returned video or another file instead of audio. No incorrect attachment was sent.");
  }
  const fileName = safeFileName(cleanTitle, "Toluwalase-XMD-download") + "." + media.extension;

  if (media.kind === "video") {
    await ctx.send({ video: media.buffer, mimetype: media.mimetype, fileName, caption });
  } else if (media.kind === "audio") {
    await ctx.send({ audio: media.buffer, mimetype: media.mimetype, fileName, ptt: false });
    await ctx.reply(caption);
  } else if (media.kind === "image") {
    await ctx.send({ image: media.buffer, mimetype: media.mimetype, fileName, caption });
  } else {
    throw new Error("The provider returned a file type WhatsApp cannot preview as media.");
  }
}

async function downloadWithToluwalaseApi(input, format, fallbackTitle = "") {
  const base = String(process.env.TOLUWALASE_API_URL || "https://toluwalase-api.onrender.com").trim().replace(/\/+$/, "");
  const apiKey = String(process.env.TOLUWALASE_API_KEY || "").trim();
  if (!apiKey) throw new Error("TOLUWALASE_API_KEY is not configured in the bot environment.");
  const request = async (path, params, timeoutMs, accept) => {
    const url = new URL(base + path);
    for (const [key, value] of Object.entries(params || {})) url.searchParams.set(key, String(value));
    let response;
    try {
      response = await fetch(url, {
        headers: { accept: accept || "application/json,application/octet-stream", "x-api-key": apiKey },
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch (error) {
      if (error?.name === "TimeoutError" || error?.name === "AbortError") throw new Error("Toluwalase API request timed out. Please try again.");
      throw new Error("Could not connect to Toluwalase API.");
    }
    if (!response.ok) {
      let detail = "HTTP " + response.status;
      try { const payload = await response.json(); detail = payload?.detail || payload?.message || detail; } catch {}
      throw new Error("Toluwalase API: " + String(detail).slice(0, 220));
    }
    return response;
  };

  let mediaUrl = String(input || "").trim();
  let title = fallbackTitle || "Toluwalase-XMD media";
  let source = "Toluwalase API";
  if (!/^https:\/\//i.test(mediaUrl)) {
    if (mediaUrl.length < 2 || mediaUrl.length > 160) throw new Error("Enter a valid search phrase or supported public HTTPS media link.");
    const searchResponse = await request("/v1/search", { q: mediaUrl, source: "auto", limit: 8 }, 50000, "application/json");
    const payload = await searchResponse.json();
    const results = Array.isArray(payload?.results) ? payload.results : [];
    const selected = results.find(item => typeof item?.url === "string" && /^https:\/\//i.test(item.url)) ||
      results.find(item => typeof item?.id === "string" && /^[A-Za-z0-9_-]{11}$/.test(item.id));
    if (!selected) throw new Error("Toluwalase API search returned no usable result.");
    mediaUrl = /^https:\/\//i.test(String(selected.url || "")) ? selected.url : "https://www.youtube.com/watch?v=" + selected.id;
    title = String(selected.title || title);
    source = String(selected.source || payload?.source || source);
  }

  // Avoid a separate metadata extraction before downloading. The download
  // endpoint performs its own extraction, so this removes a redundant request
  // and avoids making YouTube's bot-check run twice.
  const response = await request("/v1/download", { url: mediaUrl, format }, 210000,
    format === "mp3" ? "audio/mpeg,application/octet-stream" : "video/mp4,application/octet-stream");
  const declaredLength = Number(response.headers.get("content-length") || 0);
  if (declaredLength > 64 * 1024 * 1024) throw new Error("The media file is larger than the bot's 64 MB WhatsApp limit.");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length) throw new Error("Toluwalase API returned an empty media file.");
  if (bytes.length > 64 * 1024 * 1024) throw new Error("The media file is larger than the bot's 64 MB WhatsApp limit.");

  const isMp4 = bytes.length > 12 && bytes.toString("ascii", 4, 8) === "ftyp";
  const isMp3 = bytes.toString("ascii", 0, 3) === "ID3" ||
    (bytes.length > 1 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
  const type = String(response.headers.get("content-type") || "").toLowerCase();
  if (format === "mp4") {
    if (!isMp4) throw new Error("Toluwalase API did not return a valid MP4 video.");
    return {
      title: String(title).replace(/[\r\n*_~]/g, " ").slice(0, 140), source,
      media: { buffer: bytes, mimetype: "video/mp4", extension: "mp4", kind: "video", durationSeconds: readMp4DurationSeconds(bytes) }
    };
  }
  if (!isMp3) {
    if (type.includes("text/html") || type.includes("application/json")) throw new Error("Toluwalase API returned an error page instead of audio.");
    throw new Error("Toluwalase API did not return a valid MP3 audio file.");
  }
  return {
    title: String(title).replace(/[\r\n*_~]/g, " ").slice(0, 140), source,
    media: { buffer: bytes, mimetype: "audio/mpeg", extension: "mp3", kind: "audio" }
  };
}


async function downloadSongFromToluwalaseApi(query) {
  const base = String(process.env.TOLUWALASE_API_URL || "https://toluwalase-api.onrender.com").trim().replace(/\/+$/, "");
  const apiKey = String(process.env.TOLUWALASE_API_KEY || "").trim();
  if (!apiKey) throw new Error("TOLUWALASE_API_KEY is not configured in the bot environment.");

  const url = new URL(base + "/v1/song");
  url.searchParams.set("q", query);
  let response;
  try {
    response = await fetch(url, {
      headers: { accept: "audio/mpeg,application/octet-stream", "x-api-key": apiKey },
      signal: AbortSignal.timeout(210000)
    });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw new Error("Toluwalase song search timed out.");
    }
    throw new Error("Could not connect to Toluwalase song search.");
  }

  if (!response.ok) {
    let detail = "HTTP " + response.status;
    try {
      const payload = await response.json();
      detail = payload?.detail || payload?.message || detail;
    } catch {}
    throw new Error("Toluwalase song search: " + String(detail).slice(0, 220));
  }

  const declaredLength = Number(response.headers.get("content-length") || 0);
  if (declaredLength > 64 * 1024 * 1024) {
    throw new Error("The song is larger than the bot's 64 MB WhatsApp limit.");
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > 64 * 1024 * 1024) {
    throw new Error("Toluwalase song search returned an empty or oversized audio file.");
  }

  const isMp3 = bytes.toString("ascii", 0, 3) === "ID3" ||
    (bytes.length > 1 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
  if (!isMp3) {
    throw new Error("Toluwalase song search did not return a valid MP3 file.");
  }

  const title = String(response.headers.get("x-media-title") || query)
    .replace(/[\r\n*_~]/g, " ").slice(0, 140);
  const source = String(response.headers.get("x-media-source") || "SoundCloud via Toluwalase API");
  return {
    title,
    source,
    media: { buffer: bytes, mimetype: "audio/mpeg", extension: "mp3", kind: "audio" }
  };
}

function findSpotifyTrack(payload) {
  const queue = [payload];
  const seen = new Set();
  while (queue.length) {
    const value = queue.shift();
    if (!value || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value);
    if (Array.isArray(value)) {
      queue.push(...value);
      continue;
    }
    const title = value.name || value.title || value.trackName;
    const spotifyUrl = value.external_urls?.spotify || value.spotifyUrl ||
      value.trackUrl || value.url;
    const trackId = value.id || value.trackId;
    if (typeof title === "string" && title.trim() &&
        (typeof spotifyUrl === "string" && /open\.spotify\.com\/track\//i.test(spotifyUrl) ||
         typeof trackId === "string" && /^[A-Za-z0-9]{22}$/.test(trackId))) return value;
    for (const child of Object.values(value)) {
      if (child && typeof child === "object") queue.push(child);
    }
  }
  return null;
}

function findAudioDownloadUrl(payload) {
  const queue = [payload];
  const seen = new Set();
  const candidates = [];
  while (queue.length) {
    const value = queue.shift();
    if (!value || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value);
    if (Array.isArray(value)) {
      queue.push(...value);
      continue;
    }
    for (const [key, child] of Object.entries(value)) {
      if (typeof child === "string" && /^https:\/\//i.test(child)) {
        const priority = /mp3|audio|download|file|url|link/i.test(key) ? 0 : 1;
        candidates.push({ url: child, priority });
      } else if (child && typeof child === "object") {
        queue.push(child);
      }
    }
  }
  candidates.sort((a, b) => a.priority - b.priority);
  for (const candidate of candidates) {
    const url = safeMediaUrl(candidate.url, "full song audio");
    if (url) return url;
  }
  return "";
}

function findYouTubeMusicTrack(payload) {
  const queue = [payload];
  const seen = new Set();
  while (queue.length) {
    const value = queue.shift();
    if (!value || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value);
    if (Array.isArray(value)) {
      queue.push(...value);
      continue;
    }
    const videoId = value.videoId || value.video_id || value.videoid ||
      value.youtubeId || value.youtube_id ||
      (typeof value.id === "string" && /^[A-Za-z0-9_-]{11}$/.test(value.id) ? value.id : "");
    if (typeof videoId === "string" && /^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      return { ...value, videoId };
    }
    for (const child of Object.values(value)) {
      if (child && typeof child === "object") queue.push(child);
    }
  }
  return null;
}

export function findYouTubeMediaUrls(payload, kind) {
  const queue = [{ value: payload, path: [] }];
  const seen = new Set();
  const candidates = new Map();
  let visited = 0;

  while (queue.length && visited < 5000) {
    const current = queue.shift();
    const value = current?.value;
    const path = current?.path || [];
    visited += 1;

    if (typeof value === "string") {
      const raw = value.trim();
      if (/^https:\/\//i.test(raw)) {
        const safeUrl = safeMediaUrl(raw, kind);
        let parsed;
        try { parsed = safeUrl ? new URL(safeUrl) : null; } catch { parsed = null; }
        if (parsed && !/youtube\.com\/(watch|shorts)|youtu\.be\//i.test(safeUrl)) {
          const keyPath = path.join(".").toLowerCase();
          const filePath = parsed.pathname.toLowerCase();
          if (!/thumbnail|image|cover|artwork|avatar|channel|watchpage|youtubeurl|preview/i.test(keyPath) &&
              !/\.(jpg|jpeg|png|webp|gif|svg)(?:$|\?)/i.test(filePath)) {
            const audioExt = /\.(mp3|m4a|aac|ogg|opus|wav|flac)(?:$|\?)/i.test(filePath);
            const videoExt = /\.(mp4|m4v|mov|webm|mkv|3gp)(?:$|\?)/i.test(filePath);
            const context = keyPath;
            const typeScore = kind === "audio"
              ? (/audio|mp3|m4a|sound|stream/i.test(context) ? 0 : audioExt ? 1 : /download|file|media|url|link/i.test(context) ? 2 : 4)
              : (/video|mp4|m4v/i.test(context) ? 0 : videoExt ? 1 : /download|file|media|url|link/i.test(context) ? 2 : 4);
            const typeConflict = kind === "audio"
              ? videoExt || /video|mp4|m4v/i.test(context)
              : audioExt || /audio|mp3|m4a/i.test(context);
            if (!typeConflict) {
              const score = typeScore + (parsed.protocol === "https:" ? 0 : 5);
              const prior = candidates.get(safeUrl);
              if (prior == null || score < prior.score) candidates.set(safeUrl, { url: safeUrl, score });
            }
          }
        }
      } else if (raw.startsWith("{") || raw.startsWith("[")) {
        try { queue.push({ value: JSON.parse(raw), path: [...path, "json"] }); } catch {}
      }
      continue;
    }

    if (!value || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value);
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) {
        queue.push({ value: value[i], path: [...path, String(i)] });
      }
    } else {
      const entries = Object.entries(value).sort(([a], [b]) => {
        const priority = key => /audio|video|mp3|mp4|download|file|media|url|link|format/i.test(key) ? 0 : 1;
        return priority(a) - priority(b);
      });
      for (const [key, child] of entries) queue.push({ value: child, path: [...path, key] });
    }
  }

  return [...candidates.values()].sort((a, b) => a.score - b.score).map(item => item.url);
}

async function sendYouTubeMediaCandidates(ctx, candidates, title, kind, track, fallbackState) {
  const failures = [];
  for (const url of candidates.slice(0, 12)) {
    try {
      const media = await fetchMediaFile(url, kind, {
        allowMissingMp4Duration: kind === "video"
      });
      if (media.kind !== kind) {
        failures.push("wrong media type");
        continue;
      }
      if (kind === "video" && !media.durationSeconds) {
        if (!fallbackState.media) fallbackState.media = { url, media };
        failures.push("playable MP4 has no duration metadata; retained as last-resort fallback");
        continue;
      }
      await sendDownloadedMedia(ctx, url, title, {
        type: kind === "video" ? "video/mp4" : "audio/mpeg",
        extension: kind === "video" ? "mp4" : "mp3",
        quality: track?.quality || ""
      }, kind, media);
      return true;
    } catch (error) {
      failures.push(String(error?.message || error).slice(0, 140));
    }
  }
  fallbackState.failures.push(...failures);
  return false;
}

async function runYouTubeSearchMediaFallback(ctx, kind) {
  const query = String(ctx.args || "").trim();
  if (!query) throw new Error("Usage: " + ctx.config.prefix + ctx.commandName + " search phrase");
  if (/^https?:\/\//i.test(query)) {
    throw new Error("Use a search phrase with !" + ctx.commandName + "; use !ytvideo <YouTube URL> for a link.");
  }
  if (query.length > 180) throw new Error("Keep the search under 180 characters.");
  await ctx.reply(kind === "video"
    ? "🎬 Searching YouTube for the requested video..."
    : "🎧 Searching YouTube for the requested audio...");

  const api = "https://api.omegatech.app/api/download/ytultra";
  const search = await requestExternalJson(api, { action: "search", query }, 60000);
  const track = findYouTubeMusicTrack(search);
  if (!track) throw new Error("YouTube search returned no usable video result.");

  const videoUrl = "https://www.youtube.com/watch?v=" + track.videoId;
  const title = String(track.title || track.name || track.trackName || query)
    .replace(/[\r\n*_~]/g, " ").slice(0, 140);
  const providers = [
    {
      label: "YouTube Extra format resolver",
      endpoint: "https://api.omegatech.app/api/download/YouTube-extra",
      params: { action: "parse", url: videoUrl }
    },
    {
      label: "YouTube DL",
      endpoint: "https://api.omegatech.app/api/download/yt-dl",
      params: { url: videoUrl, quality: "720" }
    },
    {
      label: "YouTube Mate",
      endpoint: "https://api.omegatech.app/api/download/Yt-mate",
      params: { action: "download", url: videoUrl, format: "mp4" }
    },
    {
      label: "YouTube downloader",
      endpoint: "https://api.omegatech.app/api/download/YouTube",
      params: { action: "download", url: videoUrl, type: kind, quality: "720", bitrate: "192" }
    },
    {
      label: "Universal media resolver v3",
      endpoint: "https://api.omegatech.app/api/download/All-downloader-v3",
      params: { action: "resolve", url: videoUrl, audioOnly: kind === "audio" }
    },
    {
      label: "Universal media resolver",
      endpoint: "https://api.omegatech.app/api/download/all",
      params: { action: "resolve", url: videoUrl, quality: "720", engine: "auto" }
    },
    {
      label: "YouTube Ultra",
      endpoint: api,
      params: { action: "download", url: videoUrl }
    },
    {
      label: "YouTube Lite",
      endpoint: "https://api.omegatech.app/api/download/Yt-lite",
      params: { action: kind, url: videoUrl, res: 720 }
    }
  ];
  const failures = [];
  const fallbackState = { media: null, failures: [] };
  for (const provider of providers) {
    try {
      const payload = await requestExternalJson(provider.endpoint, provider.params, 90000);
      const candidates = findYouTubeMediaUrls(payload, kind);
      if (!candidates.length) {
        failures.push(provider.label + " returned no media links");
        continue;
      }
      const sent = await sendYouTubeMediaCandidates(ctx, candidates, title, kind, track, fallbackState);
      if (sent) return;
      failures.push(provider.label + ": no sendable media candidate");
    } catch (error) {
      failures.push(provider.label + ": " + String(error?.message || error).slice(0, 180));
    }
  }

  if (kind === "video" && fallbackState.media) {
    await ctx.reply("⚠️ I found a playable video, but its source has no duration metadata. Sending the video instead of failing.");
    await sendDownloadedMedia(ctx, fallbackState.media.url, title, {
      type: "video/mp4",
      extension: "mp4",
      quality: track?.quality || "",
      durationWarning: true
    }, kind, fallbackState.media.media);
    return;
  }

  throw new Error("Could not prepare the requested YouTube " + kind +
    " after trying the available download services. " + failures.join(" | ").slice(0, 1100));
}

async function runYouTubeSearchVideo(ctx) {
  return runYouTubeSearchMedia(ctx, "video");
}

async function runYouTubeSearchAudio(ctx) {
  return runYouTubeSearchMedia(ctx, "audio");
}


function findAppleMusicFullAudioUrl(payload) {
  const queue = [{ value: payload, path: [] }];
  const seen = new Set();
  const candidates = [];
  while (queue.length) {
    const { value, path } = queue.shift();
    if (!value || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const child of value) queue.push({ value: child, path });
      continue;
    }
    for (const [key, child] of Object.entries(value)) {
      const keyPath = [...path, key].join(".").toLowerCase();
      if (typeof child === "string" && /^https:\/\//i.test(child)) {
        if (/preview|sample|30.?sec|snippet|clip/i.test(keyPath)) continue;
        if (!/audio|mp3|m4a|stream|download|media|file|source|url/i.test(keyPath)) continue;
        const url = safeMediaUrl(child, "Apple Music full-track audio");
        if (!url) continue;
        const score = (/download|full.?track|stream/i.test(keyPath) ? 0 : 2) +
          (/preview|sample/i.test(url) ? 100 : 0);
        candidates.push({ url, score });
      } else if (child && typeof child === "object") {
        queue.push({ value: child, path: [...path, key] });
      }
    }
  }
  candidates.sort((a, b) => a.score - b.score);
  return candidates[0]?.url || "";
}

async function downloadFromAppleMusic(query) {
  const catalog = await requestExternalJson("https://itunes.apple.com/search", { term: query, entity: "song", limit: 10, country: "ng" }, 45000);
  const tracks = Array.isArray(catalog?.results) ? catalog.results : [];
  if (!tracks.length) throw new Error("Apple Music search returned no matching tracks.");
  const normalized = query.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const track = tracks.find(item => String(item.trackName || "").toLowerCase() === normalized) || tracks.find(item => (String(item.trackName || "") + " " + String(item.artistName || "")).toLowerCase().includes(normalized)) || tracks[0];
  const trackUrl = safeMediaUrl(track.trackViewUrl, "Apple Music track page");
  if (!trackUrl) throw new Error("Apple Music search did not return a valid track page.");
  const payload = await requestExternalJson("https://api.omegatech.app/api/Search/Applemusic", { action: "download", query, url: trackUrl }, 90000);
  // Apple Music catalog responses can expose a short preview alongside the
  // provider's full-track download. Never select a preview/sample URL.
  const audioUrl = findAppleMusicFullAudioUrl(payload);
  if (!audioUrl) throw new Error("Apple Music provider returned no full-track download URL (preview links are rejected).");
  const data = responseData(payload);
  return { audioUrl, title: [data.title || track.trackName || query, data.artist || track.artistName || ""].filter(Boolean).join(" - ") };
}
async function downloadFromYouTubeMusic(query) {
  const search = await requestExternalJson(
    "https://api.omegatech.app/api/download/play",
    { action: "search", query },
    60000
  );
  const track = findYouTubeMusicTrack(search);
  if (!track) throw new Error("The alternate music search returned no playable track.");
  const download = await requestExternalJson(
    "https://api.omegatech.app/api/download/play",
    { action: "download", videoId: track.videoId, format: "mp3" },
    90000
  );
  const audioUrl = findAudioDownloadUrl(download);
  if (!audioUrl) {
    const detail = String(download?.message || download?.error || "").slice(0, 160);
    throw new Error(detail || "The alternate music provider did not return an audio file.");
  }
  const title = String(track.title || track.name || track.trackName || query)
    .replace(/[\r\n*_\x60~]/g, " ").slice(0, 130);
  const artist = String(track.artist || track.artistName || track.channelName || track.author || "")
    .replace(/[\r\n*_\x60~]/g, " ").slice(0, 100);
  return { audioUrl, title: artist ? title + " - " + artist : title };
}

function providerItems(payload) {
  const data = payload?.data?.data || payload?.data || payload?.result || payload;
  return Array.isArray(data?.items) ? data.items : [];
}

function findProviderAudioUrl(payload) {
  const queue = [payload], seen = new Set(), found = [];
  while (queue.length) {
    const value = queue.shift();
    if (!value || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value);
    if (Array.isArray(value)) { queue.push(...value); continue; }
    for (const [key, child] of Object.entries(value)) {
      if (typeof child === "string" && /^https:\/\//i.test(child)) {
        const k = key.toLowerCase();
        if (/audio|mp3|stream|download|media|file|source|url/i.test(k) &&
            !/image|thumbnail|cover|artwork|photo|youtube|page|webpage/i.test(k)) {
          found.push({ url: child, score: /mp3|audio|stream|download/i.test(k) ? 0 : 1 });
        }
      } else if (child && typeof child === "object") queue.push(child);
    }
  }
  found.sort((a, b) => a.score - b.score);
  for (const item of found) {
    const url = safeMediaUrl(item.url, "song audio");
    if (url) return url;
  }
  return "";
}

function bestAudiomackItem(items, query) {
  const q = query.toLowerCase();
  return items.find(item => String(item.title || "").toLowerCase() === q) ||
    items.find(item => (String(item.title || "") + " " + String(item.artist || "")).toLowerCase().includes(q)) ||
    items.find(item => item.type === "song") || items[0];
}

function bestCeenaijaItem(items, query) {
  const q = query.toLowerCase();
  return items.find(item => String(item.song || "").toLowerCase() === q) ||
    items.find(item => (String(item.song || "") + " " + String(item.artist || "")).toLowerCase().includes(q)) ||
    items.find(item => item.hasAudio) || items[0];
}

async function downloadFromAudiomack(query) {
  const search = await requestExternalJson(
    "https://api.omegatech.app/api/download/audiomack",
    { action: "search", q: query, show: "songs", limit: 10, page: 1 },
    45000
  );
  const item = bestAudiomackItem(providerItems(search), query);
  if (!item) throw new Error("Audiomack search returned no songs.");
  const params = { action: "stream" };
  if (item.artistSlug) params.artist = item.artistSlug;
  if (item.slug) params.slug = item.slug;
  if (!item.artistSlug || !item.slug) {
    if (item.pageUrl) params.url = item.pageUrl;
    else if (item.id) params.id = item.id;
  }
  const stream = await requestExternalJson(
    "https://api.omegatech.app/api/download/audiomack",
    params,
    90000
  );
  const audioUrl = findProviderAudioUrl(stream);
  if (!audioUrl) throw new Error("Audiomack stream response contained no audio URL.");
  return { audioUrl, title: [item.title, item.artist].filter(Boolean).join(" - ") || query };
}

async function downloadFromCeenaija(query) {
  const search = await requestExternalJson(
    "https://api.omegatech.app/api/download/ceenaija",
    { action: "search", q: query, page: 1, limit: 10 },
    45000
  );
  const item = bestCeenaijaItem(providerItems(search), query);
  if (!item) throw new Error("Ceenaija search returned no songs.");
  if (item.hasAudio === false) throw new Error("The selected Ceenaija result has no audio.");
  const params = { action: "info" };
  if (item.id != null) params.id = item.id;
  else if (item.link) params.url = item.link;
  else throw new Error("Ceenaija result did not include an info identifier.");
  const info = await requestExternalJson(
    "https://api.omegatech.app/api/download/ceenaija",
    params,
    90000
  );
  const audioUrl = findProviderAudioUrl(info);
  if (!audioUrl) throw new Error("Ceenaija info response contained no audio URL.");
  return {
    audioUrl,
    title: item.fullTitle || [item.song, item.artist].filter(Boolean).join(" - ") || query
  };
}


async function runLegacyMediaFallback(ctx, sourceUrl, label, primaryError) {
  const failures = ["Toluwalase API: " + String(primaryError?.message || primaryError).slice(0, 160)];
  try {
    const fileUrl = new URL(AIO_FILE_API);
    fileUrl.searchParams.set("url", sourceUrl);
    await sendDownloadedMedia(ctx, fileUrl.toString(), label + " media");
    return;
  } catch (error) {
    failures.push("Zuko AIO: " + String(error?.message || error).slice(0, 140));
  }
  const endpoints = [
    { label: "OmegaTech universal v3", url: "https://api.omegatech.app/api/download/All-downloader-v3",
      params: { action: "resolve", url: sourceUrl, quality: "720" } },
    { label: "OmegaTech universal", url: "https://api.omegatech.app/api/download/all",
      params: { action: "resolve", url: sourceUrl, quality: "720", engine: "auto" } }
  ];
  for (const provider of endpoints) {
    try {
      const payload = await requestExternalJson(provider.url, provider.params, 90000);
      const selected = chooseMedia(responseData(payload));
      if (!selected?.url) throw new Error("No downloadable media URL was returned.");
      const extension = extensionOf(selected.item, selected.url);
      const kind = mediaKind(selected.item, extension, "video");
      await sendDownloadedMedia(ctx, selected.url, selected.item?.title || label + " media", {
        type: kind === "audio" ? "audio/mpeg" : kind === "image" ? "image/jpeg" : "video/mp4",
        extension: extension || (kind === "audio" ? "mp3" : kind === "image" ? "jpg" : "mp4"),
        quality: selected.item?.quality || "available"
      }, kind);
      return;
    } catch (error) {
      failures.push(provider.label + ": " + String(error?.message || error).slice(0, 140));
    }
  }
  throw new Error("All media download providers failed. " + failures.join(" | "));
}

async function runAio(ctx, sourceUrl, label = "MEDIA") {
  await ctx.reply(unicodeBox("📥 " + label + " DOWNLOAD",
    "🔗 Source: " + sourceUrl + "\n\nTrying Toluwalase API first, with backup providers if needed...",
    { footer: false }));
  try {
    const result = await downloadWithToluwalaseApi(sourceUrl, "mp4", label + " media");
    await sendDownloadedMedia(ctx, "", result.title, {
      type: "video/mp4", extension: "mp4", quality: "up to 720p"
    }, "video", result.media);
    return;
  } catch (error) {
    await runLegacyMediaFallback(ctx, sourceUrl, label, error);
  }
}

async function runYouTubeSearchMedia(ctx, kind) {
  const query = String(ctx.args || "").trim();
  if (!query) throw new Error("Usage: " + ctx.config.prefix + ctx.commandName + " search phrase");
  if (/^https?:\/\//i.test(query)) throw new Error("Use a search phrase here; use !ytvideo with a YouTube link.");
  await ctx.reply(kind === "video" ? "🎬 Searching with Toluwalase API first..." : "🎧 Searching with Toluwalase API first...");
  try {
    const result = await downloadWithToluwalaseApi(query, kind === "video" ? "mp4" : "mp3");
    await ctx.reply("⬇️ Found *" + result.title + "* on " + result.source + ". Sending...");
    await sendDownloadedMedia(ctx, "", result.title, {
      type: kind === "video" ? "video/mp4" : "audio/mpeg",
      extension: kind === "video" ? "mp4" : "mp3"
    }, kind, result.media);
    return;
  } catch (error) {
    await ctx.reply("⚠️ Toluwalase API failed. Trying the backup search providers...");
    return runYouTubeSearchMediaFallback(ctx, kind);
  }
}



async function runSong(ctx) {
  const query = String(ctx.args || "").trim();
  if (!query) throw new Error("Usage: " + ctx.config.prefix + ctx.commandName + " song title, artist, or supported media link");
  if (query.length > 180) throw new Error("Keep the song search under 180 characters.");
  await ctx.reply("🎵 Searching for your audio with Toluwalase API first...");
  const failures = [];
  try {
    const result = await downloadSongFromToluwalaseApi(query);
    await ctx.reply("⬇️ Found *" + result.title + "* on " + result.source + ". Sending the audio...");
    await sendDownloadedMedia(ctx, "", result.title, {
      isAudio: true, type: "audio/mpeg", extension: "mp3"
    }, "audio", result.media);
    return;
  } catch (error) {
    failures.push("Toluwalase API: " + String(error?.message || error).slice(0, 150));
  }
  for (const [provider, downloader] of [
    ["Apple Music", downloadFromAppleMusic],
    ["OmegaTech Play", downloadFromYouTubeMusic],
    ["Audiomack", downloadFromAudiomack],
    ["Ceenaija", downloadFromCeenaija]
  ]) {
    try {
      const result = await downloader(query);
      const cleanTitle = String(result.title || query).replace(/[\r\n*_~]/g, " ").slice(0, 150);
      await ctx.reply("⬇️ Found *" + cleanTitle + "* on " + provider + ". Sending the audio...");
      await sendDownloadedMedia(ctx, result.audioUrl, result.title, {
        isAudio: true, type: "audio/mpeg", extension: "mp3"
      }, "audio");
      return;
    } catch (error) {
      failures.push(provider + ": " + String(error?.message || error).slice(0, 140));
    }
  }
  throw new Error("All song providers failed. " + failures.join(" | "));
}

async function runYouTubeVideo(ctx) {
  const url = requirePlatformUrl(ctx, "YouTube", PLATFORM_HOSTS.ytmp4);
  await ctx.reply("🎬 Preparing the YouTube video with Toluwalase API first...");
  try {
    const result = await downloadWithToluwalaseApi(url, "mp4", "YouTube video");
    await sendDownloadedMedia(ctx, "", result.title, { type: "video/mp4", extension: "mp4", quality: "up to 720p" }, "video", result.media);
    return;
  } catch (error) {
    await runLegacyMediaFallback(ctx, url, "YOUTUBE", error);
  }
}



export default [
  {
    name: "aio",
    category: "Downloads",
    description: "Download supported public media links through Toluwalase API.",
    run: async ctx => {
      const url = requirePlatformUrl(ctx, "supported media", [
        ...PLATFORM_HOSTS.fb, ...PLATFORM_HOSTS.twitter, ...PLATFORM_HOSTS.instagram,
        ...PLATFORM_HOSTS.ytmp4, ...PLATFORM_HOSTS.tiktok
      ]);
      await runAio(ctx, url);
    }
  },
  {
    name: "fb",
    category: "Downloads",
    description: "Download a Facebook video using Toluwalase API.",
    run: async ctx => runAio(ctx, requirePlatformUrl(ctx, "Facebook", PLATFORM_HOSTS.fb), "FACEBOOK")
  },
  {
    name: "twitter",
    category: "Downloads",
    description: "Download a public X/Twitter video using the all-in-one media provider.",
    run: async ctx => runAio(ctx, requirePlatformUrl(ctx, "X/Twitter", PLATFORM_HOSTS.twitter), "X / TWITTER")
  },
  {
    name: "instagram",
    category: "Downloads",
    description: "Download public Instagram media using the all-in-one media provider.",
    run: async ctx => runAio(ctx, requirePlatformUrl(ctx, "Instagram", PLATFORM_HOSTS.instagram), "INSTAGRAM")
  },
  {
    name: "ytmp4",
    category: "Downloads",
    description: "Download public YouTube media using the all-in-one media provider.",
    run: async ctx => runAio(ctx, requirePlatformUrl(ctx, "YouTube", PLATFORM_HOSTS.ytmp4), "YOUTUBE")
  },
  {
    name: "tiktok",
    aliases: ["ttdl"],
    category: "Downloads",
    description: "Download public TikTok media using the all-in-one media provider.",
    run: async ctx => runAio(ctx, requirePlatformUrl(ctx, "TikTok", PLATFORM_HOSTS.tiktok), "TIKTOK")
  },
  {
    name: "song",
    aliases: ["play2", "ytsearch", "musicsearch"],
    category: "Downloads",
    description: "Search using Toluwalase API and send audio for content you are authorised to download.",
    run: runSong
  },
  {
    name: "play",
    category: "Downloads",
    description: "Search YouTube and send a video as a WhatsApp attachment.",
    run: runYouTubeSearchVideo
  },
  {
    name: "ytaudio",
    category: "Downloads",
    description: "Search YouTube and send audio as a WhatsApp attachment.",
    run: runYouTubeSearchAudio
  },
  {
    name: "ytvideo",
    category: "Downloads",
    description: "Download a YouTube video URL as a WhatsApp attachment.",
    run: runYouTubeVideo
  }
];
