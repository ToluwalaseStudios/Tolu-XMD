import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { parentPort, workerData } from "node:worker_threads";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import {
  buildWhatsAppStickerMeta,
  createSoundSticker,
  injectWhatsAppExif,
  parseWebpInfo
} from "wa-sound-sticker";

const FFMPEG_BIN = typeof ffmpegStatic === "string" ? ffmpegStatic : ffmpegStatic?.path || "ffmpeg";
const FFPROBE_BIN = typeof ffprobeStatic === "string" ? ffprobeStatic : ffprobeStatic?.path || "ffprobe";
const binaryDirs = [FFMPEG_BIN, FFPROBE_BIN].filter(path.isAbsolute).map(path.dirname);
if (binaryDirs.length) process.env.PATH = [...new Set([...binaryDirs, process.env.PATH || ""])].filter(Boolean).join(path.delimiter);

function run(binary, args, label) {
  try {
    execFileSync(binary || label, args, { timeout: 90_000, stdio: ["ignore", "ignore", "pipe"] });
  } catch (error) {
    const detail = Buffer.isBuffer(error?.stderr) ? error.stderr.toString("utf8") : "";
    throw new Error((detail || error?.message || label + " failed").trim().slice(-260));
  }
}

function probeDuration(filePath) {
  try {
    const result = execFileSync(FFPROBE_BIN, [
      "-v", "error", "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1", filePath
    ], { timeout: 15_000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const seconds = Number.parseFloat(result);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  } catch { return 0; }
}

function encodeWhatsAppOpus(sourcePath, maxDurationSec) {
  const directory = mkdtempSync(path.join(tmpdir(), "tolu-opus-"));
  const firstPass = path.join(directory, "stereo-64k.ogg");
  const finalPath = path.join(directory, "mono-32k.ogg");
  try {
    const duration = Math.max(0.5, Math.min(20, Number(maxDurationSec) || 10));
    const common = ["-y", "-hide_banner", "-loglevel", "error", "-i", sourcePath, "-map", "0:a:0", "-vn", "-t", String(duration)];
    run(FFMPEG_BIN, [...common, "-ac", "2", "-ar", "48000", "-c:a", "libopus", "-b:a", "64k", "-f", "ogg", firstPass], "ffmpeg");
    run(FFMPEG_BIN, ["-y", "-hide_banner", "-loglevel", "error", "-i", firstPass, "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "48000", "-c:a", "libopus", "-b:a", "32k", "-vbr", "on", "-f", "ogg", finalPath], "ffmpeg");
    const audioBuffer = readFileSync(finalPath);
    if (audioBuffer.length < 100 || audioBuffer.length > 950_000 || audioBuffer.subarray(0, 4).toString("ascii") !== "OggS" || !audioBuffer.includes(Buffer.from("OpusHead"))) {
      throw new Error("The audio encoder did not produce a valid WhatsApp-sized Ogg/Opus track.");
    }
    return { audioBuffer, audioSeconds: Math.max(1, Math.round(probeDuration(finalPath) || duration)) };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

/**
 * Encode the video visual independently. This avoids the previous double
 * metadata-injection path and explicitly enforces square animated WebP output.
 */
function encodeSquareAnimatedVideo(filePath, durationSec, outputPath) {
  const duration = Math.max(0.5, Math.min(10, Number(durationSec) || probeDuration(filePath) || 5));
  run(FFMPEG_BIN, [
    "-y", "-hide_banner", "-loglevel", "error",
    "-i", filePath, "-t", String(duration), "-an",
    "-vf", "fps=15,scale=512:512:force_original_aspect_ratio=increase,crop=512:512,setsar=1,format=rgba",
    "-c:v", "libwebp_anim", "-loop", "0", "-q:v", "65",
    outputPath
  ], "ffmpeg");
  const webp = readFileSync(outputPath);
  const info = parseWebpInfo(webp);
  if (!info.isAnimated || info.width !== 512 || info.height !== 512) {
    throw new Error("Video encoder output check failed: " + info.width + "x" + info.height + ", animated=" + info.isAnimated + ".");
  }
  return webp;
}

try {
  const options = workerData.options || {};
  const audioSource = options.useVideoAudio ? options.filePath : options.audioPath;
  if (!audioSource) throw new Error("No audio source was supplied for the sound sticker.");
  const { audioBuffer, audioSeconds } = encodeWhatsAppOpus(audioSource, options.maxDurationSec);
  const soundSha256 = createHash("sha256").update(audioBuffer).digest("base64");
  const emojis = Array.isArray(options.emojis) && options.emojis.length ? options.emojis : ["🔊"];
  const exifMeta = buildWhatsAppStickerMeta({
    packName: options.packName,
    publisher: options.publisher,
    emojis,
    soundSha256
  });

  let rawWebp;
  const directory = mkdtempSync(path.join(tmpdir(), "tolu-sound-webp-"));
  try {
    if (options.useVideoAudio) {
      rawWebp = encodeSquareAnimatedVideo(options.filePath, audioSeconds, path.join(directory, "square-animated.webp"));
    } else {
      const visual = await createSoundSticker({
        ...options,
        useVideoAudio: false,
        audioPath: null,
        audioUrl: null,
        ffmpegBin: FFMPEG_BIN,
        ffprobeBin: FFPROBE_BIN
      });
      rawWebp = visual.webpBuffer;
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }

  const webpBuffer = injectWhatsAppExif(rawWebp, exifMeta, {
    forceAnimatedDurationMs: audioSeconds * 1000
  });
  const webpInfo = parseWebpInfo(webpBuffer);
  if (!webpInfo.isAnimated || webpInfo.width !== 512 || webpInfo.height !== 512) {
    throw new Error("Final sticker verification failed: " + webpInfo.width + "x" + webpInfo.height + ", animated=" + webpInfo.isAnimated + ".");
  }
  if (webpBuffer.length > 950_000) throw new Error("The finished animated sticker exceeds WhatsApp's 950 KB limit.");
  const actualHash = createHash("sha256").update(audioBuffer).digest("base64");
  if (actualHash !== soundSha256 || webpInfo.exifMeta?.["sound-sha256"] !== actualHash) {
    throw new Error("The audio bytes and WebP sound hash do not match.");
  }
  parentPort.postMessage({
    ok: true,
    webpBuffer: Uint8Array.from(webpBuffer),
    audioBuffer: Uint8Array.from(audioBuffer),
    audioSeconds,
    audioMimetype: "audio/ogg; codecs=opus",
    isAnimated: webpInfo.isAnimated,
    emojis,
    width: webpInfo.width,
    height: webpInfo.height,
    soundSha256,
    exifMeta: webpInfo.exifMeta
  });
} catch (error) {
  parentPort.postMessage({ ok: false, error: String(error?.message || error || "Sound sticker conversion failed").slice(0, 300) });
}
