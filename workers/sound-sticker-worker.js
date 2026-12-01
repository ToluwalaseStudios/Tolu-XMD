import { createHash } from "node:crypto";
import { parentPort, workerData } from "node:worker_threads";
import { createSoundSticker } from "wa-sound-sticker";

try {
  const media = await createSoundSticker(workerData.options);
  if (!media.audioBuffer || !media.webpBuffer) {
    throw new Error("The converter did not produce both the sticker and audio tracks.");
  }
  const actualHash = createHash("sha256").update(media.audioBuffer).digest("base64");
  if (!media.soundSha256 || actualHash !== media.soundSha256 ||
      media.exifMeta?.["sound-sha256"] !== media.soundSha256) {
    throw new Error("Sound sticker audio hash does not match the hash embedded in its WebP EXIF metadata.");
  }
  if (media.audioMimetype !== "audio/ogg; codecs=opus" ||
      media.audioBuffer.subarray(0, 4).toString("ascii") !== "OggS" ||
      !media.audioBuffer.includes(Buffer.from("OpusHead"))) {
    throw new Error("The sound track is not a valid Ogg/Opus audio stream.");
  }
  if (media.webpBuffer.subarray(0, 4).toString("ascii") !== "RIFF" ||
      media.webpBuffer.subarray(8, 12).toString("ascii") !== "WEBP") {
    throw new Error("The visual track is not a valid WebP sticker.");
  }
  parentPort.postMessage({
    ok: true,
    webpBuffer: Uint8Array.from(media.webpBuffer),
    audioBuffer: Uint8Array.from(media.audioBuffer),
    audioSeconds: media.audioSeconds,
    audioMimetype: media.audioMimetype,
    isAnimated: media.isAnimated,
    emojis: media.emojis,
    width: media.width,
    height: media.height,
    soundSha256: media.soundSha256,
    exifMeta: media.exifMeta
  });
} catch (error) {
  parentPort.postMessage({
    ok: false,
    error: String(error?.message || error || "Sound sticker conversion failed").slice(0, 300)
  });
}
