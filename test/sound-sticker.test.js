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
