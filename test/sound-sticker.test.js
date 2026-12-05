import test from "node:test";
import assert from "node:assert/strict";
import commands, { handlePendingSoundStickerAudio, SOUND_STICKER_BRANDING } from "../commands/custom/sound-sticker.js";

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

test("all created sound stickers use a square crop and Toluwalase Gothic pack branding", () => {
  assert.equal(SOUND_STICKER_BRANDING.fit, "cover");
  assert.equal(SOUND_STICKER_BRANDING.packName, "𝕿𝖔𝖑𝖚𝖜𝖆𝖑𝖆𝖘𝖊");
  assert.equal(SOUND_STICKER_BRANDING.publisher, "Toluwalase Studios");
});

test("sound sticker conversion keeps synchronized audio metadata and sends through the library codec", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../workers/sound-sticker-worker.js", import.meta.url), "utf8");
  const command = await readFile(new URL("../commands/custom/sound-sticker.js", import.meta.url), "utf8");
  for (const value of ["createSoundSticker(options)", "parseWebpInfo", "soundSha256", "audio/ogg; codecs=opus"]) {
    assert.ok(worker.includes(value), "Missing synchronized conversion validation: " + value);
  }
  assert.ok(!worker.includes("encodeWhatsAppOpus"));
  assert.ok(!worker.includes("targetDurationSec: audioSeconds"));
  assert.ok(command.includes("sendSoundSticker"));
  assert.ok(command.includes("soundSha256: actualHash"));
  assert.ok(command.includes('fit: "cover"'));
  assert.ok(!command.includes("generateWAMessageFromContent"));
  assert.ok(!command.includes("audioStickerMessage:"));
});

test("sound sticker codec round-trips the native field-134 audio envelope", async () => {
  const { proto } = await import("@whiskeysockets/baileys");
  const {
    extractSoundStickerInfo,
    installSoundStickerCodec,
    registerPendingSoundSticker
  } = await import("wa-sound-sticker");
  installSoundStickerCodec(proto);

  const audioMessage = proto.Message.AudioMessage.create({
    url: "https://cdn.example/audio.ogg",
    mimetype: "audio/ogg; codecs=opus",
    seconds: 2,
    mediaKey: Buffer.alloc(32, 3),
    fileSha256: Buffer.alloc(32, 4),
    fileEncSha256: Buffer.alloc(32, 5),
    fileLength: 123
  });
  const stickerMessage = proto.Message.StickerMessage.create({
    url: "https://cdn.example/sticker.webp",
    mimetype: "image/webp",
    mediaKey: Buffer.alloc(32, 6),
    fileSha256: Buffer.alloc(32, 7),
    fileEncSha256: Buffer.alloc(32, 8),
    width: 512,
    height: 512,
    isAnimated: true
  });
  registerPendingSoundSticker(stickerMessage, {
    audioBytes: proto.Message.AudioMessage.encode(audioMessage).finish(),
    emojis: "🔊"
  });

  const encoded = proto.Message.encode(proto.Message.create({ stickerMessage })).finish();
  const decoded = proto.Message.decode(encoded);
  const info = extractSoundStickerInfo(decoded);
  assert.equal(info?.hasAudio, true);
  assert.equal(info?.audioMessage?.mimetype, "audio/ogg; codecs=opus");
  assert.equal(info?.stickerMessage?.width, 512);
});
