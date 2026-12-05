import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { downloadMediaMessage } from "@whiskeysockets/baileys";
import {
  downloadSoundSticker,
  extractSoundStickerInfo,
  sendSoundSticker
} from "wa-sound-sticker";
import { resolveQuotedMessage } from "./vv.js";
import { unwrapMessage } from "../../lib/message-utils.js";

const pendingSessions = new Map();
const PENDING_TTL_MS = 3 * 60 * 1000;
const MAX_PENDING_SESSIONS = 32;
const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const STICKER_WORKER_TIMEOUT_MS = 150_000;
const stickerWorkerUrl = new URL("../../workers/sound-sticker-worker.js", import.meta.url);

export const SOUND_STICKER_BRANDING = Object.freeze({
  packName: "𝕿𝖔𝖑𝖚𝖜𝖆𝖑𝖆𝖘𝖊",
  publisher: "Toluwalase Studios",
  fit: "cover"
});

function sessionKey(jid, senderJid) {
  return String(jid || "") + "|" + String(senderJid || "");
}

function prunePendingSessions() {
  const now = Date.now();
  for (const [key, entry] of pendingSessions) {
    if (entry.expiresAt <= now) pendingSessions.delete(key);
  }
  while (pendingSessions.size > MAX_PENDING_SESSIONS) {
    pendingSessions.delete(pendingSessions.keys().next().value);
  }
}

async function withTempDirectory(run) {
  const directory = await mkdtemp(path.join(tmpdir(), "tolu-sound-sticker-"));
  try {
    return await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

async function downloadMessageBuffer(sock, message) {
  const buffer = await downloadMediaMessage(
    message,
    "buffer",
    {},
    { reuploadRequest: original => sock.updateMediaMessage(original) }
  );
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw new Error("WhatsApp did not return the media data.");
  }
  if (buffer.length > MAX_MEDIA_BYTES) {
    throw new Error("The replied media is too large to process (25 MB maximum).");
  }
  return buffer;
}

function createSoundStickerInWorker(options) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(stickerWorkerUrl, { workerData: { options } });
    let settled = false;
    const timer = setTimeout(() => {
      finish(new Error("Sound sticker conversion exceeded 150 seconds. Try a shorter or smaller video."));
      void worker.terminate();
    }, STICKER_WORKER_TIMEOUT_MS);

    function finish(error, result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve({
        ...result,
        webpBuffer: Buffer.from(result.webpBuffer),
        audioBuffer: result.audioBuffer ? Buffer.from(result.audioBuffer) : null
      });
    }

    worker.once("message", result => {
      if (!result?.ok) {
        finish(new Error(result?.error || "Sticker conversion failed."));
        return;
      }
      finish(null, result);
    });
    worker.once("error", error => finish(error));
    worker.once("exit", code => {
      if (!settled && code !== 0) finish(new Error("Sticker conversion worker stopped unexpectedly (code " + code + ")."));
      else if (!settled) finish(new Error("Sticker conversion worker exited without returning a result."));
    });
  });
}

async function sendCreatedSoundSticker(sock, jid, media) {
  if (!Buffer.isBuffer(media.webpBuffer) || !media.webpBuffer.length ||
      !Buffer.isBuffer(media.audioBuffer) || !media.audioBuffer.length) {
    throw new Error("The converter did not produce both the sticker and its audio.");
  }
  if (media.audioMimetype !== "audio/ogg; codecs=opus" ||
      media.audioBuffer.subarray(0, 4).toString("ascii") !== "OggS" ||
      !media.audioBuffer.includes(Buffer.from("OpusHead"))) {
    throw new Error("The audio track is not WhatsApp-compatible Ogg/Opus.");
  }
  const actualHash = createHash("sha256").update(media.audioBuffer).digest("base64");
  if (!media.soundSha256 || actualHash !== media.soundSha256 ||
      media.exifMeta?.["sound-sha256"] !== actualHash) {
    throw new Error("The sticker audio does not match its embedded sound metadata.");
  }
  const sent = await sendSoundSticker(sock, jid, {
    webpBuffer: media.webpBuffer,
    audioBuffer: media.audioBuffer,
    audioSeconds: media.audioSeconds,
    audioMimetype: media.audioMimetype,
    soundSha256: actualHash,
    exifMeta: media.exifMeta,
    width: media.width || 512,
    height: media.height || 512,
    isAnimated: true,
    emojis: media.emojis || ["🔊"],
    logger: sock.logger
  });
  if (!sent?.messageId || !sent.hasAudio || sent.width !== 512 || sent.height !== 512) {
    throw new Error("WhatsApp did not confirm the native sound-sticker send payload.");
  }
}

async function createFromVideo(sock, jid, videoBuffer) {
  return withTempDirectory(async directory => {
    const videoPath = path.join(directory, "source-video.mp4");
    await writeFile(videoPath, videoBuffer);
    const media = await createSoundStickerInWorker({
      filePath: videoPath,
      useVideoAudio: true,
      maxDurationSec: 10,
      ...SOUND_STICKER_BRANDING,
      emojis: ["🔊"]
    });
    await sendCreatedSoundSticker(sock, jid, media);
  });
}

async function createFromStickerAndAudio(sock, jid, stickerBuffer, audioBuffer) {
  return withTempDirectory(async directory => {
    const stickerPath = path.join(directory, "source-sticker.webp");
    const audioPath = path.join(directory, "source-audio");
    await Promise.all([
      writeFile(stickerPath, stickerBuffer),
      writeFile(audioPath, audioBuffer)
    ]);
    const media = await createSoundStickerInWorker({
      filePath: stickerPath,
      audioPath,
      maxDurationSec: 10,
      ...SOUND_STICKER_BRANDING,
      emojis: ["🔊"]
    });
    await sendCreatedSoundSticker(sock, jid, media);
  });
}

function errorText(error) {
  return String(error?.message || error || "Unknown processing error")
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, 200);
}

export async function handlePendingSoundStickerAudio({ sock, jid, msg, senderJid, reply }) {
  prunePendingSessions();
  const body = unwrapMessage(msg?.message);
  if (!body?.audioMessage) return false;

  const key = sessionKey(jid, senderJid);
  const pending = pendingSessions.get(key);
  if (!pending) return false;

  pendingSessions.delete(key);
  try {
    const audioBuffer = await downloadMessageBuffer(sock, msg);
    await createFromStickerAndAudio(sock, jid, pending.stickerBuffer, audioBuffer);
    await reply({ text: "🔊 Your sound sticker is ready." });
  } catch (error) {
    await reply({ text: "⚠️ I couldn't create the sound sticker: " + errorText(error) });
  }
  return true;
}

const soundStickerCommand = {
  name: "soundsticker",
  aliases: ["soundstick"],
  category: "Media & Tools",
  description: "Create a sound sticker from a video or pair an animated sticker with your next audio message.",
  run: async ctx => {
    const reference = resolveQuotedMessage(ctx);
    if (!reference?.message?.message) {
      await ctx.reply(
        "Reply to a video to use its original sound, or reply to an animated sticker and then send an audio/voice message."
      );
      return;
    }

    const body = unwrapMessage(reference.message.message);
    if (body.videoMessage) {
      await ctx.reply("⏳ Creating your square sound sticker. This can take a little while…");
      try {
        const videoBuffer = await downloadMessageBuffer(ctx.sock, reference.message);
        await createFromVideo(ctx.sock, ctx.jid, videoBuffer);
        await ctx.reply("🔊 Your sound sticker is ready.");
      } catch (error) {
        await ctx.reply("⚠️ Sound sticker creation failed: " + errorText(error));
      }
      return;
    }

    if (body.stickerMessage) {
      const existing = extractSoundStickerInfo(reference.message);
      if (existing?.hasAudio) {
        await ctx.reply("That sticker already has sound. Reply to it with " +
          ctx.config.prefix + "soundaudio to extract its audio.");
        return;
      }

      const stickerBuffer = await downloadMessageBuffer(ctx.sock, reference.message);
      const key = sessionKey(ctx.jid, ctx.senderJid);
      prunePendingSessions();
      pendingSessions.set(key, {
        stickerBuffer,
        expiresAt: Date.now() + PENDING_TTL_MS
      });
      prunePendingSessions();
      await ctx.reply(
        "🎞️ Sticker received. Now send an audio file or voice note in this chat within 3 minutes. I'll combine it with the sticker."
      );
      return;
    }

    await ctx.reply("⚠️ Reply to a video or sticker with " + ctx.config.prefix + "soundsticker.");
  }
};

const soundAudioCommand = {
  name: "soundaudio",
  category: "Media & Tools",
  description: "Extract the audio attached to a WhatsApp sound sticker.",
  run: async ctx => {
    const reference = resolveQuotedMessage(ctx);
    if (!reference?.message) {
      await ctx.reply("Reply to a sound sticker with " + ctx.config.prefix + "soundaudio.");
      return;
    }

    const info = extractSoundStickerInfo(reference.message);
    if (!info?.hasAudio) {
      await ctx.reply("⚠️ The replied sticker has no attached sound audio.");
      return;
    }

    const result = await downloadSoundSticker(
      reference.message,
      {},
      { reuploadRequest: original => ctx.sock.updateMediaMessage(original) }
    );
    if (!Buffer.isBuffer(result.audioBuffer) || !result.audioBuffer.length) {
      await ctx.reply("⚠️ WhatsApp did not return the sticker's audio data.");
      return;
    }

    await ctx.send({
      audio: result.audioBuffer,
      mimetype: "audio/ogg; codecs=opus",
      ptt: false
    });
    await ctx.reply("✅ Sound sticker audio extracted.");
  }
};

export default [soundStickerCommand, soundAudioCommand];
