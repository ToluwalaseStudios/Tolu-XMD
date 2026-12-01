import { parentPort, workerData } from "node:worker_threads";
import path from "node:path";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import { createSoundStickerMedia } from "../lib/sound-sticker-media.js";
const ffmpegBin = typeof ffmpegStatic === "string" ? ffmpegStatic : ffmpegStatic?.path || "ffmpeg";
const ffprobeBin = typeof ffprobeStatic === "string" ? ffprobeStatic : ffprobeStatic?.path || "ffprobe";
const binaryDirs = [ffmpegBin, ffprobeBin].filter(path.isAbsolute).map(path.dirname);
if (binaryDirs.length) process.env.PATH = [...new Set([...binaryDirs, process.env.PATH || ""])].filter(Boolean).join(path.delimiter);
try {
  const media = await createSoundStickerMedia(workerData?.options || {}, { ffmpegBin, ffprobeBin });
  parentPort.postMessage({ ok:true, webpBuffer:Uint8Array.from(media.webpBuffer), audioBuffer:Uint8Array.from(media.audioBuffer), audioSeconds:media.audioSeconds, audioMimetype:media.audioMimetype, isAnimated:media.isAnimated, emojis:media.emojis, width:media.width, height:media.height, soundSha256:media.soundSha256, exifMeta:media.exifMeta });
} catch (error) {
  parentPort.postMessage({ ok:false, error:String(error?.message || error || "Sound sticker conversion failed").slice(0,300) });
}
