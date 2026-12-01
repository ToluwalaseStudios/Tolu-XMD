import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import ffmpegPath from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
const ffprobePath = typeof ffprobeStatic === "string" ? ffprobeStatic : ffprobeStatic.path;
import { proto } from "@whiskeysockets/baileys";
import commands, { handlePendingSoundStickerAudio, SOUND_STICKER_BRANDING } from "../commands/custom/sound-sticker.js";
import { createSoundSticker, sendSoundSticker, scanWireFields, extractSoundStickerInfo, parseWebpInfo } from "wa-sound-sticker";
import { createSoundStickerMedia } from "../lib/sound-sticker-media.js";

test("sound sticker commands are regular Media & Tools commands", () => {
  assert.deepEqual(commands.map(command => command.name), ["soundsticker", "soundaudio"]);
  for (const command of commands) {
    assert.equal(command.category, "Media & Tools");
    assert.equal(typeof command.run, "function");
  }
});

test("pending sound sticker handler leaves unrelated messages untouched", async () => {
  const handled = await handlePendingSoundStickerAudio({
    sock: {},
    jid: "123@s.whatsapp.net",
    msg: { message: { conversation: "hello" } },
    senderJid: "123@s.whatsapp.net",
    reply: async () => {}
  });
  assert.equal(handled, false);
});

test("all created sound stickers retain Toluwalase pack branding and square crop", () => {
  assert.equal(SOUND_STICKER_BRANDING.fit, "cover");
  assert.equal(SOUND_STICKER_BRANDING.packName, "𝕿𝖔𝖑𝖚𝖜𝖆𝖑𝖆𝖘𝖊");
  assert.equal(SOUND_STICKER_BRANDING.publisher, "Toluwalase Studios");
});


test("video sound sticker uses two-pass Opus and embeds the exact final audio hash", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "tolu-two-pass-opus-"));
  try {
    const videoPath = path.join(directory, "source.mp4");
    execFileSync(ffmpegPath, [
      "-y", "-hide_banner", "-loglevel", "error",
      "-f", "lavfi", "-i", "color=c=green:s=320x240:r=15:d=2",
      "-f", "lavfi", "-i", "sine=frequency=500:duration=2",
      "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p",
      "-c:a", "aac", videoPath
    ], { timeout: 30000, stdio: "ignore" });
    const media = await createSoundStickerMedia({
      filePath: videoPath, useVideoAudio: true, maxDurationSec: 5,
      packName: SOUND_STICKER_BRANDING.packName,
      publisher: SOUND_STICKER_BRANDING.publisher,
      fit: "cover", emojis: ["🔊"]
    }, { ffmpegBin: ffmpegPath, ffprobeBin: ffprobePath });
    assert.ok(media.audioBuffer.length > 0);
    const finalAudioPath = path.join(directory, "final-audio.ogg");
    await writeFile(finalAudioPath, media.audioBuffer);
    const audioProbe = JSON.parse(execFileSync(ffprobePath, [
      "-v", "error", "-select_streams", "a:0",
      "-show_entries", "stream=codec_name,sample_rate,channels",
      "-of", "json", finalAudioPath
    ], { encoding: "utf8" }));
    assert.equal(audioProbe.streams[0].codec_name, "opus");
    assert.equal(audioProbe.streams[0].sample_rate, "48000");
    assert.equal(audioProbe.streams[0].channels, 1);
    assert.equal(media.audioMimetype, "audio/ogg; codecs=opus");
    assert.equal(media.width, 512);
    assert.equal(media.height, 512);
    assert.equal(parseWebpInfo(media.webpBuffer).exifMeta["sound-sha256"], media.soundSha256);
    assert.ok(media.audioSeconds >= 1 && media.audioSeconds <= 3);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("official sender relays a real field-134 sound sticker with separate sticker and audio uploads", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "tolu-native-sound-send-"));
  try {
    const binDir = path.join(directory, "bin");
    await import("node:fs/promises").then(fs => fs.mkdir(binDir));
    await symlink(ffmpegPath, path.join(binDir, "ffmpeg"));
    await symlink(ffprobePath, path.join(binDir, "ffprobe"));
    process.env.PATH = [binDir, process.env.PATH || ""].join(path.delimiter);
    const imagePath = path.join(directory, "source.png");
    const audioPath = path.join(directory, "source.wav");
    await sharp({ create: { width: 320, height: 240, channels: 4, background: { r: 20, g: 130, b: 70, alpha: 1 } } }).png().toFile(imagePath);
    execFileSync(ffmpegPath, ["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=500:duration=1.5", "-ar", "48000", "-ac", "1", audioPath], { timeout: 30000, stdio: "ignore" });
    const media = await createSoundStickerMedia({
      filePath: imagePath,
      audioPath,
      maxDurationSec: 5,
      packName: SOUND_STICKER_BRANDING.packName,
      publisher: SOUND_STICKER_BRANDING.publisher,
      fit: SOUND_STICKER_BRANDING.fit,
      emojis: ["🔊"]
    }, { ffmpegBin: ffmpegPath, ffprobeBin: ffprobePath });
    const uploadedTypes = [];
    const relayed = [];
    const sock = {
      authState: { creds: { me: { id: "100@s.whatsapp.net" } } },
      user: { id: "100@s.whatsapp.net" },
      async waUploadToServer(_stream, { mediaType }) {
        uploadedTypes.push(mediaType);
        return { mediaUrl: "https://mmg.whatsapp.net/" + mediaType + "/test", directPath: "/" + mediaType + "/test" };
      },
      async relayMessage(jid, message, options) {
        assert.ok(message.stickerMessage, "Baileys must classify the outer message as a sticker");
        const wireBytes = proto.Message.encode(message).finish();
        relayed.push({ jid, message, options, wireBytes });
      }
    };
    const sent = await sendSoundSticker(sock, "200@s.whatsapp.net", {
      webpBuffer: media.webpBuffer,
      audioBuffer: media.audioBuffer,
      audioSeconds: media.audioSeconds,
      audioMimetype: media.audioMimetype,
      soundSha256: media.soundSha256,
      exifMeta: media.exifMeta,
      width: media.width,
      height: media.height,
      isAnimated: media.isAnimated,
      emojis: media.emojis,
      packName: SOUND_STICKER_BRANDING.packName,
      publisher: SOUND_STICKER_BRANDING.publisher
    });
    assert.equal(sent.hasAudio, true);
    assert.deepEqual(uploadedTypes, ["audio", "sticker"]);
    assert.equal(relayed.length, 1);
    const fields = scanWireFields(relayed[0].wireBytes);
    assert.ok(fields.some(field => field.fieldNum === 134), "wire payload must contain native audioStickerMessage field 134");
    const decoded = proto.Message.decode(relayed[0].wireBytes);
    const info = extractSoundStickerInfo(decoded);
    assert.equal(info.hasAudio, true);
    assert.equal(info.audioMimetype, "audio/ogg; codecs=opus");
    assert.equal(info.emojis, "🔊");
    assert.equal(info.stickerMessage.width, 512);
    assert.equal(info.stickerMessage.height, 512);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("sound sticker command uses the supported wa-sound-sticker sender, not a hand-built top-level wrapper", async () => {
  const { readFile } = await import("node:fs/promises");
  const command = await readFile(new URL("../commands/custom/sound-sticker.js", import.meta.url), "utf8");
  assert.match(command, /sendSoundSticker\(sock, jid/);
  assert.match(command, /webpBuffer: media\.webpBuffer/);
  assert.match(command, /audioBuffer: media\.audioBuffer/);
  assert.doesNotMatch(command, /generateWAMessageFromContent|audioStickerMessage:\s*\{/);
});
