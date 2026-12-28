import test from "node:test";
import assert from "node:assert/strict";
import { generateWAMessage, proto } from "@whiskeysockets/baileys";
import { createAfterReadSendMessage } from "../lib/disappearing-settings.js";

test("Baileys 7.3.1 serializes After Reading duration into WhatsApp ContextInfo", async () => {
  const generated = await generateWAMessage(
    "2348012345678@s.whatsapp.net",
    { text: "temporary test", contextInfo: { afterReadDuration: 5 } },
    { userJid: "2348000000000@s.whatsapp.net" }
  );

  const encoded = proto.Message.encode(generated.message).finish();
  const decoded = proto.Message.decode(encoded);
  assert.equal(decoded.extendedTextMessage?.contextInfo?.afterReadDuration, 5);
  assert.equal(decoded.extendedTextMessage?.contextInfo?.expiration, undefined);
});

test("chat-wide After Reading rule is injected into normal bot sends", async () => {
  const calls = [];
  const original = async (...args) => {
    calls.push(args);
    return { key: { id: "test-message" } };
  };
  const wrapped = createAfterReadSendMessage(original, async jid => jid === "group@g.us" ? 30 : 0);

  await wrapped("group@g.us", { text: "automatic" });
  assert.equal(calls[0][1].contextInfo.afterReadDuration, 30);

  await wrapped("other@s.whatsapp.net", { text: "ordinary" });
  assert.equal(calls[1][1].contextInfo, undefined);

  await wrapped("group@g.us", { delete: { remoteJid: "group@g.us", id: "x" } });
  assert.ok(calls[2][1].delete);
  assert.equal(calls[2][1].contextInfo, undefined);
});
