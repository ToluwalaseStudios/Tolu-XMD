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
const bundledBinaryDirectories = [FFMPEG_BIN, FFPROBE_BIN]
  .filter(binary => path.isAbsolute(binary))
  .map(binary => path.dirname(binary));
if (bundledBinaryDirectories.length) {
  process.env.PATH = [...new Set([...bundledBinaryDirectories, process.env.PATH || ""])]
    .filter(Boolean)
    .join(path.delimiter);
}

function run(binary, args, label) {
  try {
    execFileSync(binary || label, args, {
      timeout: 90_000,
      stdio: ["ignore", "ignore", "pipe"]
    });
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
  } catch {
    return 0;
  }
}

/**
 * WhatsApp mobile can reject otherwise valid Opus made by a single mono encode.
 * Use the verified stereo-64k -> mono-32k Ogg/Opus pipeline instead.
 */
function encodeWhatsAppOpus(sourcePath, maxDurationSec) {
  const directory = mkdtempSync(path.join(tmpdir(), "tolu-opus-"));
  const firstPass = path.join(directory, "stereo-64k.ogg");
  const finalPath = path.join(directory, "mono-32k.ogg");
  try {
    const duration = Math.max(0.5, Math.min(20, Number(maxDurationSec) || 10));
    const common = ["-y", "-hide_banner", "-loglevel", "error", "-i", sourcePath, "-map", "0:a:0", "-vn", "-t", String(duration)];
    run(FFMPEG_BIN, [
      ...common, "-ac", "2", "-ar", "48000",
      "-c:a", "libopus", "-b:a", "64k", "-f", "ogg", firstPass
    ], "ffmpeg");
    run(FFMPEG_BIN, [
      "-y", "-hide_banner", "-loglevel", "error", "-i", firstPass,
      "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "48000",
      "-c:a", "libopus", "-b:a", "32k", "-vbr", "on", "-f", "ogg", finalPath
    ], "ffmpeg");
    const audioBuffer = readFileSync(finalPath);
    if (audioBuffer.length < 100 || audioBuffer.length > 950_000 ||
        audioBuffer.subarray(0, 4).toString("ascii") !== "OggS" ||
        !audioBuffer.includes(Buffer.from("OpusHead"))) {
      throw new Error("The two-pass audio encoder did not produce a valid WhatsApp-sized Ogg/Opus track.");
    }
    const actualSeconds = probeDuration(finalPath);
    return {
      audioBuffer,
      audioSeconds: Math.max(1, Math.round(actualSeconds || duration))
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

try {
  const options = workerData.options || {};
  const audioSource = options.useVideoAudio ? options.filePath : options.audioPath;
  const visualOptions = {
    ...options,
    useVideoAudio: false,
    audioPath: null,
    audioUrl: null,
    ffmpegBin: options.ffmpegBin || FFMPEG_BIN,
    ffprobeBin: options.ffprobeBin || FFPROBE_BIN
  };
  const media = await createSoundSticker(visualOptions);

  if (audioSource) {
    const { audioBuffer, audioSeconds } = encodeWhatsAppOpus(audioSource, options.maxDurationSec);
    const soundSha256 = createHash("sha256").update(audioBuffer).digest("base64");
    const emojis = media.emojis?.length ? media.emojis : ["🔊"];
    const exifMeta = buildWhatsAppStickerMeta({
      packName: options.packName,
      publisher: options.publisher,
      emojis,
      soundSha256
    });
    media.webpBuffer = injectWhatsAppExif(media.webpBuffer, exifMeta, {
      forceAnimatedDurationMs: audioSeconds * 1000
    });
    media.audioBuffer = audioBuffer;
    media.audioSeconds = audioSeconds;
    media.audioMimetype = "audio/ogg; codecs=opus";
    media.soundSha256 = soundSha256;
    media.exifMeta = exifMeta;
    media.isAnimated = true;
  }

  if (!media.webpBuffer || media.webpBuffer.subarray(0, 4).toString("ascii") !== "RIFF" ||
      media.webpBuffer.subarray(8, 12).toString("ascii") !== "WEBP") {
    throw new Error("The visual track is not a valid WebP sticker.");
  }
  if (media.audioBuffer) {
    const actualHash = createHash("sha256").update(media.audioBuffer).digest("base64");
    if (actualHash !== media.soundSha256 || media.exifMeta?.["sound-sha256"] !== actualHash) {
      throw new Error("The audio bytes and WebP sound hash do not match.");
    }
    if (media.audioMimetype !== "audio/ogg; codecs=opus" ||
        media.audioBuffer.subarray(0, 4).toString("ascii") !== "OggS" ||
        !media.audioBuffer.includes(Buffer.from("OpusHead"))) {
      throw new Error("The sound track is not a valid Ogg/Opus audio stream.");
    }
  }
  const webpInfo = parseWebpInfo(media.webpBuffer);
  if (media.audioBuffer && (!webpInfo.isAnimated || webpInfo.width !== 512 || webpInfo.height !== 512)) {
    throw new Error("A sound sticker must be a 512x512 animated WebP.");
  }

  parentPort.postMessage({
    ok: true,
    webpBuffer: Uint8Array.from(media.webpBuffer),
    audioBuffer: media.audioBuffer ? Uint8Array.from(media.audioBuffer) : null,
    audioSeconds: media.audioSeconds,
    audioMimetype: media.audioMimetype,
    isAnimated: media.isAnimated,
    emojis: media.emojis,
    width: webpInfo.width,
    height: webpInfo.height,
    soundSha256: media.soundSha256,
    exifMeta: media.exifMeta
  });
} catch (error) {
  parentPort.postMessage({
    ok: false,
    error: String(error?.message || error || "Sound sticker conversion failed").slice(0, 300)
  });
}
