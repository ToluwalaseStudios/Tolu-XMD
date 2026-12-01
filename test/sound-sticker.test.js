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

test("sound sticker sender preserves the exact audio hash and EXIF metadata", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../workers/sound-sticker-worker.js", import.meta.url), "utf8");
  const command = await readFile(new URL("../commands/custom/sound-sticker.js", import.meta.url), "utf8");
  for (const value of ["createSoundSticker(options)", "parseWebpInfo", "soundSha256", "audio/ogg; codecs=opus"]) {
    assert.ok(worker.includes(value), "Missing synchronized conversion validation: " + value);
  }
  assert.ok(!worker.includes("encodeWhatsAppOpus"));
  assert.ok(!worker.includes("targetDurationSec: audioSeconds"));
  assert.ok(command.includes("audioMessage: audioPrepared.audioMessage"));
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

test("native Baileys schema round-trips the real field-134 sound-sticker envelope", async () => {
  const { proto } = await import("@whiskeysockets/baileys");
  const sample = proto.Message.fromObject({
    audioStickerMessage: {
      message: {
        stickerMessage: {
          mimetype: "image/webp",
          width: 512,
          height: 512,
          isAnimated: true,
          premium: 0,
          emojis: "🔊",
          audioMessage: {
            url: "https://mmg.whatsapp.net/audio.ogg",
            mimetype: "audio/ogg; codecs=opus",
            seconds: 4,
            fileLength: 1234,
            mediaKey: Buffer.alloc(32, 9),
            fileSha256: Buffer.alloc(32, 10),
            fileEncSha256: Buffer.alloc(32, 11),
            directPath: "/v/t62.7117-24/audio"
          }
        }
      }
    }
  });
  const encoded = proto.Message.encode(sample).finish();
  const decoded = proto.Message.decode(encoded);
  const sticker = decoded.audioStickerMessage?.message?.stickerMessage;
  assert.ok(sticker, "Missing native field-134 sticker envelope");
  assert.equal(sticker.audioMessage?.mimetype, "audio/ogg; codecs=opus");
  assert.equal(sticker.audioMessage?.seconds, 4);
  assert.equal(sticker.width, 512);
  assert.ok(encoded.includes(Buffer.from([0xb2, 0x08])), "Encoded message must contain field 134");
});

test("sound sticker command uses the native Baileys audioStickerMessage send path", async () => {
  const { readFile } = await import("node:fs/promises");
  const command = await readFile(new URL("../commands/custom/sound-sticker.js", import.meta.url), "utf8");
  assert.ok(command.includes("prepareWAMessageMedia"));
  assert.ok(command.includes("generateWAMessageFromContent"));
  assert.ok(command.includes("audioStickerMessage:"));
  assert.ok(command.includes("audioMessage: audioPrepared.audioMessage"));
  assert.ok(!command.includes("sendSoundSticker(sock"), "Do not route outbound audio through the old pending WeakMap sender.");
});
