import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";
import { downloadMediaMessage } from "@whiskeysockets/baileys";
import { getContextInfo, unwrapMessage, normalizeJid } from "../lib/message-utils.js";
import { safeFileName } from "../lib/api-client.js";

const MAX_BYTES = 45 * 1024 * 1024;
const TIMEOUT_MS = 120000;

function quotedOrCurrent(ctx) {
  const info = getContextInfo(ctx.msg?.message);
  if (info?.stanzaId) {
    const target = ctx.getMessageByKey?.({
      remoteJid: ctx.jid,
      id: info.stanzaId,
      participant: info.participant
    });
    if (target) return target;
  }
  return ctx.msg;
}

function findMedia(message) {
  const body = unwrapMessage(message?.message || message);
  for (const key of ["videoMessage", "audioMessage", "stickerMessage"]) {
    if (body?.[key]) return { key, node: body[key] };
  }
  return null;
}

async function getMedia(ctx, expected) {
  const target = quotedOrCurrent(ctx);
  const found = findMedia(target);
  if (!found || (expected && found.key !== expected)) {
    const wording = expected === "videoMessage" ? "Reply to a video" :
      expected === "audioMessage" ? "Reply to an audio or voice note" :
      expected === "stickerMessage" ? "Reply to a sticker" :
      "Reply to a video, audio or sticker";
    throw new Error(wording + " with " + ctx.config.prefix + ctx.commandName + ".");
  }
  let data;
  try {
    data = await downloadMediaMessage(target, "buffer", {}, {
      reuploadRequest: ctx.sock.updateMediaMessage
    });
  } catch {
    throw new Error("WhatsApp could not retrieve that media. Ask the sender to resend it and try again.");
  }
  const buffer = Buffer.from(data || []);
  if (!buffer.length) throw new Error("The media attachment is empty.");
  if (buffer.length > MAX_BYTES) throw new Error("This converter accepts files up to 45 MB.");
  return { buffer, node: found.node, kind: found.key };
}

function runFfmpeg(args, timeout = TIMEOUT_MS) {
  if (!ffmpegPath) throw new Error("FFmpeg is unavailable in this deployment.");
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, ["-hide_banner", "-loglevel", "error", "-y", ...args], {
      stdio: ["ignore", "ignore", "pipe"]
    });
    let stderr = "";
    child.stderr.on("data", chunk => {
      if (stderr.length < 5000) stderr += chunk.toString();
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("Media conversion timed out. Try a shorter or smaller file."));
    }, timeout);
    child.once("error", error => {
      clearTimeout(timer);
      reject(new Error("FFmpeg could not start: " + error.message));
    });
    child.once("close", code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error("Media conversion failed. " + stderr.trim().slice(-500)));
    });
  });
}

async function convert(ctx, expected, outputExt, outputMime, argsFactory, sendType, label) {
  const { buffer, node } = await getMedia(ctx, expected);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tolu-xmd-convert-"));
  const input = path.join(dir, "input." + (expected === "videoMessage" ? "mp4" : expected === "stickerMessage" ? "webp" : "audio"));
  const output = path.join(dir, "output." + outputExt);
  try {
    await fs.writeFile(input, buffer);
    await runFfmpeg(argsFactory(input, output));
    const converted = await fs.readFile(output);
    if (!converted.length || converted.length > MAX_BYTES) {
      throw new Error("The converted file is empty or exceeds the 45 MB limit.");
    }
    const fileName = safeFileName(node?.fileName || label, "toluwalase-media") + "." + outputExt;
    const payload = sendType === "audio"
      ? { audio: converted, mimetype: outputMime, fileName, ptt: false }
      : sendType === "video"
        ? { video: converted, mimetype: outputMime, fileName, caption: "Converted by Toluwalase XMD." }
        : { image: converted, mimetype: outputMime, fileName, caption: "Converted by Toluwalase XMD." };
    await ctx.send(payload);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function videoToAudio(ctx) {
  await convert(ctx, "videoMessage", "mp3", "audio/mpeg",
    (input, output) => ["-i", input, "-vn", "-map", "0:a:0", "-codec:a", "libmp3lame", "-b:a", "192k", output],
    "audio", "video-audio");
}

async function audioToVideo(ctx) {
  await convert(ctx, "audioMessage", "mp4", "video/mp4",
    (input, output) => ["-i", input, "-filter_complex",
      "[0:a]showwaves=s=720x1280:mode=line:colors=white:rate=25,format=yuv420p[v]",
      "-map", "[v]", "-map", "0:a:0", "-c:v", "libx264", "-preset", "veryfast",
      "-tune", "stillimage", "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", output],
    "video", "audio-visualizer");
}

async function stickerToImage(ctx) {
  await convert(ctx, "stickerMessage", "png", "image/png",
    (input, output) => ["-i", input, "-frames:v", "1", "-vf", "format=rgba", output],
    "image", "sticker-image");
}

function targetJid(ctx) {
  const info = getContextInfo(ctx.msg?.message);
  const mentioned = info?.mentionedJid?.[0];
  const quoted = info?.participant || info?.remoteJid;
  const input = String(ctx.args || "").trim().replace(/^@/, "").replace(/\D/g, "");
  if (mentioned) return normalizeJid(mentioned);
  if (quoted && String(quoted).includes("@")) return normalizeJid(quoted);
  if (input && input.length >= 7 && input.length <= 15) return input + "@s.whatsapp.net";
  return normalizeJid(ctx.senderJid || "");
}

async function saveProfilePicture(ctx) {
  const jid = targetJid(ctx);
  if (!jid) throw new Error("Could not identify the account. Mention someone, reply to their message, or provide a phone number with country code.");
  let url;
  try {
    url = await ctx.sock.profilePictureUrl(jid, "image");
  } catch {
    throw new Error("WhatsApp does not expose a profile photo for that account, or the photo is private.");
  }
  if (!url) throw new Error("No profile photo is available for that account.");
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  } catch {
    throw new Error("Could not download the available profile photo.");
  }
  if (!response.ok) throw new Error("WhatsApp profile-photo server returned HTTP " + response.status + ".");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > 12 * 1024 * 1024) throw new Error("Profile photo is empty or too large.");
  const type = String(response.headers.get("content-type") || "image/jpeg").split(";")[0].toLowerCase();
  if (!type.startsWith("image/")) throw new Error("WhatsApp returned a non-image response.");
  await ctx.send({ image: bytes, mimetype: type, fileName: "WhatsApp-profile-picture.jpg", caption: "Saved profile picture · Toluwalase XMD" });
}

export default [
  { name: "video2audio", aliases: ["v2a", "tomp3"], category: "Media & Tools", description: "Convert a replied-to video into MP3 audio.", run: videoToAudio },
  { name: "audio2video", aliases: ["a2v", "audiovideo"], category: "Media & Tools", description: "Turn replied-to audio into an MP4 waveform video.", run: audioToVideo },
  { name: "sticker2img", aliases: ["toimg", "stickertoimage"], category: "Media & Tools", description: "Convert a replied-to sticker into a PNG image.", run: stickerToImage },
  { name: "savepp", aliases: ["getpp", "profilepic"], category: "Media & Tools", description: "Save the available WhatsApp profile picture for yourself, a mentioned user, or a replied-to sender.", run: saveProfilePicture }
];
