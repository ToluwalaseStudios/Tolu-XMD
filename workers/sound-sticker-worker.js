import { parentPort, workerData } from "node:worker_threads";
import { createSoundSticker } from "wa-sound-sticker";

try {
  const media = await createSoundSticker(workerData.options);
  parentPort.postMessage({
    ok: true,
    webpBuffer: Uint8Array.from(media.webpBuffer),
    audioBuffer: media.audioBuffer ? Uint8Array.from(media.audioBuffer) : null,
    audioSeconds: media.audioSeconds,
    audioMimetype: media.audioMimetype,
    isAnimated: media.isAnimated,
    emojis: media.emojis
  });
} catch (error) {
  parentPort.postMessage({
    ok: false,
    error: String(error?.message || error || "Sticker conversion failed").slice(0, 300)
  });
}
