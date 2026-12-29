import test from "node:test";
import assert from "node:assert/strict";
import { generateWAMessage, proto } from "@whiskeysockets/baileys";
import { createAfterReadContextInfo, createAfterReadSendMessage } from "../lib/disappearing-settings.js";

test("Baileys serializes custom after-reading metadata into ContextInfo", async () => {
  const examples = [1, 2, 5, 3000, 3600, 31536000];
  for (const seconds of examples) {
    const generated = await generateWAMessage(
      "2348012345678@s.whatsapp.net",
      { text: "temporary test", contextInfo: createAfterReadContextInfo(seconds, 1798500000000) },
      { userJid: "2348000000000@s.whatsapp.net" }
    );

    const encoded = proto.Message.encode(generated.message).finish();
    const decoded = proto.Message.decode(encoded);
    const info = decoded.extendedTextMessage?.contextInfo;
    assert.equal(Number(info?.expiration), 0);
    assert.equal(Number(info?.ephemeralSettingTimestamp), 1798500000000);
    assert.equal(info?.disappearingMode?.initiator, 0);
    assert.equal(info?.disappearingMode?.trigger, 1);
    assert.equal(Number(info?.afterReadDuration), seconds);
  }
});

test("chat-specific after-read timer is attached to each ordinary outgoing message", async () => {
  const calls = [];
  const original = async (...args) => {
    calls.push(args);
    return { key: { id: "test-message" } };
  };
  const wrapped = createAfterReadSendMessage(original, async jid => jid === "group@g.us" ? 3000 : 0);

  await wrapped("group@g.us", { text: "automatic" }, { quoted: { key: { id: "q" } } });
  assert.equal(calls[0][1].contextInfo.afterReadDuration, 3000);
  assert.equal(calls[0][1].contextInfo.expiration, 0);
  assert.equal(calls[0][2].quoted.key.id, "q");

  await wrapped("other@s.whatsapp.net", { text: "ordinary" });
  assert.equal(calls[1][1].contextInfo, undefined);

  await wrapped("group@g.us", { delete: { remoteJid: "group@g.us", id: "x" } });
  assert.equal(calls[2][2], undefined);
  assert.equal(calls[2][1].contextInfo, undefined);
});

test("an explicit message TTL overrides the saved chat default", async () => {
  const calls = [];
  const wrapped = createAfterReadSendMessage(
    async (...args) => { calls.push(args); return {}; },
    async () => 3000
  );
  await wrapped("group@g.us", { text: "explicit" }, { ephemeralExpiration: 5 });
  assert.equal(calls[0][2].ephemeralExpiration, 5);
  assert.equal(calls[0][1].contextInfo, undefined);
});
