import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildWhatsAppStickerMeta, parseWebpInfo, probeDurationSec, transcodeToStickerWebp } from "wa-sound-sticker";

const MAX_BYTES = 950_000;
function runFfmpeg(ffmpegBin, args) {
  execFileSync(ffmpegBin, args, { timeout: 60_000, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 * 1024 * 1024 });
}

/** Encode stereo Opus 64 kbps first, then WhatsApp's mono 48 kHz / 32 kbps Ogg Opus profile. */
export async function createSoundStickerMedia(options, { ffmpegBin = "ffmpeg", ffprobeBin = "ffprobe" } = {}) {
  const filePath = options?.filePath;
  if (!filePath || !existsSync(filePath)) throw new Error("Sticker source video was not found.");
  const audioPath = options.audioPath || (options.useVideoAudio ? filePath : null);
  if (!audioPath || !existsSync(audioPath)) throw new Error("No audio track was supplied for the sound sticker.");
  const maxDuration = Math.max(0.5, Math.min(10, Number(options.maxDurationSec) || 10));
  const startSec = Math.max(0, Number(options.startSec) || 0);
  const sourceDuration = probeDurationSec(audioPath, ffprobeBin);
  if (!sourceDuration) throw new Error("The source has no readable audio duration.");
  const duration = Math.min(maxDuration, Math.max(0.2, sourceDuration - startSec));
  const stem = path.join(os.tmpdir(), "tolu-opus-" + randomBytes(8).toString("hex"));
  const stereoPath = stem + "-stereo.ogg";
  const finalPath = stem + "-mono.ogg";
  try {
    const seek = startSec > 0 ? ["-ss", startSec.toFixed(3)] : [];
    runFfmpeg(ffmpegBin, ["-y","-hide_banner","-loglevel","error",...seek,"-i",audioPath,"-t",duration.toFixed(3),"-vn","-map","0:a:0","-ar","48000","-ac","2","-c:a","libopus","-b:a","64k","-vbr","on","-f","ogg",stereoPath]);
    runFfmpeg(ffmpegBin, ["-y","-hide_banner","-loglevel","error","-i",stereoPath,"-t",duration.toFixed(3),"-vn","-map","0:a:0","-ar","48000","-ac","1","-c:a","libopus","-b:a","32k","-vbr","on","-f","ogg",finalPath]);
    const audioBuffer = readFileSync(finalPath);
    if (!audioBuffer.length || audioBuffer.length > MAX_BYTES) throw new Error("Encoded Ogg Opus audio exceeds WhatsApp's 950 KB limit.");
    const actualDuration = probeDurationSec(finalPath, ffprobeBin) || duration;
    const audioSeconds = Math.max(1, Math.round(actualDuration));
    const soundSha256 = createHash("sha256").update(audioBuffer).digest("base64");
    const exifMeta = buildWhatsAppStickerMeta({ packName: options.packName, publisher: options.publisher, emojis: options.emojis || ["🔊"], soundSha256 });
    const webp = await transcodeToStickerWebp(filePath, {
      hasAudio: true, targetDurationSec: actualDuration,
      startSec: options.useVideoAudio && !options.audioPath ? startSec : 0,
      fit: options.fit || "cover", meta: exifMeta, ffmpegBin, ffprobeBin
    });
    const webpBuffer = webp.webpBuffer;
    const info = parseWebpInfo(webpBuffer);
    if (!info.isAnimated || info.width !== 512 || info.height !== 512) throw new Error("Final animated WebP verification failed.");
    if (webpBuffer.length > MAX_BYTES) throw new Error("Animated WebP exceeds WhatsApp's 950 KB limit.");
    if (info.exifMeta?.["sound-sha256"] !== soundSha256) throw new Error("Embedded sound hash does not match the final Opus audio.");
    return { webpBuffer, audioBuffer, audioSeconds, audioMimetype:"audio/ogg; codecs=opus", soundSha256, exifMeta:info.exifMeta, width:info.width, height:info.height, isAnimated:info.isAnimated, emojis:options.emojis || ["🔊"] };
  } finally {
    for (const file of [stereoPath, finalPath]) { try { if (existsSync(file)) unlinkSync(file); } catch {} }
  }
}
