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
  for (const value of ["OggS", "OpusHead", "sound-sha256", "audio/ogg; codecs=opus"]) {
    assert.ok(worker.includes(value), "Missing audio validation: " + value);
  }
  assert.ok(command.includes("soundSha256: media.soundSha256"));
  assert.ok(command.includes("exifMeta: media.exifMeta"));
});
