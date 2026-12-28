import test from "node:test";
import assert from "node:assert/strict";
import { generateWAMessage, proto } from "@whiskeysockets/baileys";
import { createEphemeralSendMessage } from "../lib/disappearing-settings.js";

test("Baileys serializes arbitrary per-message expiration seconds into ContextInfo.expiration", async () => {
  const examples = [1, 2, 5, 3000, 3600, 31536000];
  for (const seconds of examples) {
    const generated = await generateWAMessage(
      "2348012345678@s.whatsapp.net",
      { text: "temporary test" },
      {
        userJid: "2348000000000@s.whatsapp.net",
        ephemeralExpiration: seconds
      }
    );

    const encoded = proto.Message.encode(generated.message).finish();
    const decoded = proto.Message.decode(encoded);
    assert.equal(Number(decoded.extendedTextMessage?.contextInfo?.expiration), seconds);
    assert.equal(decoded.extendedTextMessage?.contextInfo?.afterReadDuration, null);
  }
});

test("chat-specific custom expiry is attached as a per-message send option", async () => {
  const calls = [];
  const original = async (...args) => {
    calls.push(args);
    return { key: { id: "test-message" } };
  };
  const wrapped = createEphemeralSendMessage(original, async jid => jid === "group@g.us" ? 3000 : 0);

  await wrapped("group@g.us", { text: "automatic" }, { quoted: { key: { id: "q" } } });
  assert.equal(calls[0][2].ephemeralExpiration, 3000);
  assert.equal(calls[0][2].quoted.key.id, "q");

  await wrapped("other@s.whatsapp.net", { text: "ordinary" });
  assert.equal(calls[1][2], undefined);

  await wrapped("group@g.us", { delete: { remoteJid: "group@g.us", id: "x" } });
  assert.equal(calls[2][2], undefined);
});

test("an explicit message TTL overrides the saved chat default", async () => {
  const calls = [];
  const wrapped = createEphemeralSendMessage(
    async (...args) => { calls.push(args); return {}; },
    async () => 3000
  );
  await wrapped("group@g.us", { text: "explicit" }, { ephemeralExpiration: 5 });
  assert.equal(calls[0][2].ephemeralExpiration, 5);
});
