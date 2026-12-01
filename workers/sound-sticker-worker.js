import { createHash } from "node:crypto";
import { parentPort, workerData } from "node:worker_threads";
import path from "node:path";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import { createSoundSticker, parseWebpInfo } from "wa-sound-sticker";

const ffmpegBin = typeof ffmpegStatic === "string" ? ffmpegStatic : ffmpegStatic?.path || "ffmpeg";
const ffprobeBin = typeof ffprobeStatic === "string" ? ffprobeStatic : ffprobeStatic?.path || "ffprobe";
const binaryDirs = [ffmpegBin, ffprobeBin].filter(path.isAbsolute).map(path.dirname);
if (binaryDirs.length) {
  process.env.PATH = [...new Set([...binaryDirs, process.env.PATH || ""])].filter(Boolean).join(path.delimiter);
}

try {
  const options = workerData?.options || {};
  // Keep audio and video timing in the library's single conversion pipeline.
  // It probes the source's exact duration, applies the same start offset to
  // both streams, and writes the matching audio hash into the WebP metadata.
  const media = await createSoundSticker(options);
  const webpBuffer = media.webpBuffer;
  const audioBuffer = media.audioBuffer;
  if (!Buffer.isBuffer(webpBuffer) || !webpBuffer.length) {
    throw new Error("The converter did not produce an animated WebP sticker.");
  }
  if (!Buffer.isBuffer(audioBuffer) || !audioBuffer.length) {
    throw new Error("The converter did not produce the sticker audio.");
  }

  const webpInfo = parseWebpInfo(webpBuffer);
  const soundSha256 = createHash("sha256").update(audioBuffer).digest("base64");
  if (!webpInfo.isAnimated || webpInfo.width !== 512 || webpInfo.height !== 512) {
    throw new Error("Final sticker verification failed: " +
      webpInfo.width + "x" + webpInfo.height + ", animated=" + webpInfo.isAnimated + ".");
  }
  if (webpBuffer.length > 950_000 || audioBuffer.length > 950_000) {
    throw new Error("The finished sticker or audio exceeds WhatsApp's 950 KB limit.");
  }
  if (media.soundSha256 !== soundSha256 ||
      media.exifMeta?.["sound-sha256"] !== soundSha256 ||
      webpInfo.exifMeta?.["sound-sha256"] !== soundSha256) {
    throw new Error("The audio bytes and WebP sound hash do not match.");
  }
  if (media.audioMimetype !== "audio/ogg; codecs=opus") {
    throw new Error("The audio encoder did not produce WhatsApp-compatible Ogg/Opus.");
  }

  parentPort.postMessage({
    ok: true,
    webpBuffer: Uint8Array.from(webpBuffer),
    audioBuffer: Uint8Array.from(audioBuffer),
    audioSeconds: media.audioSeconds,
    audioMimetype: media.audioMimetype,
    isAnimated: webpInfo.isAnimated,
    emojis: media.emojis,
    width: webpInfo.width,
    height: webpInfo.height,
    soundSha256,
    exifMeta: webpInfo.exifMeta
  });
} catch (error) {
  parentPort.postMessage({
    ok: false,
    error: String(error?.message || error || "Sound sticker conversion failed").slice(0, 300)
  });
}
