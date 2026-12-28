import test from "node:test";
import assert from "node:assert/strict";
import { createDisappearingMessageManager } from "../lib/disappearing-messages.js";

test("only the linked account's own reaction deletes a tracked outgoing message", async () => {
  const manager = createDisappearingMessageManager();
  const calls = [];
  const sock = { sendMessage: async (...args) => calls.push(args) };
  const messageKey = { remoteJid: "chat@s.whatsapp.net", id: "out-1", fromMe: true };
  manager.register({ jid: messageKey.remoteJid, messageKey, trigger: "reaction", sock });

  assert.equal(await manager.handleReaction({
    key: messageKey,
    reaction: { key: { fromMe: false, id: "incoming-reaction" }, text: "👍" }
  }, sock), false);
  assert.equal(manager.size, 1);

  assert.equal(await manager.handleReaction({
    key: messageKey,
    reaction: { key: { fromMe: true, id: "own-reaction" }, text: "👍" }
  }, sock), true);
  assert.equal(manager.size, 0);
  assert.deepEqual(calls, [[messageKey.remoteJid, { delete: messageKey }]]);
});

test("timer registration validates duration and clears pending entries after deletion", async () => {
  const manager = createDisappearingMessageManager();
  const calls = [];
  const sock = { sendMessage: async (...args) => calls.push(args) };
  const messageKey = { remoteJid: "chat@s.whatsapp.net", id: "out-2", fromMe: true };
  assert.throws(() => manager.register({
    jid: messageKey.remoteJid, messageKey, trigger: "timer", timeoutMs: 10, sock
  }), /between 1 second and 30 days/);
  manager.register({
    jid: messageKey.remoteJid, messageKey, trigger: "timer", timeoutMs: 1000, sock
  });
  assert.equal(manager.size, 1);
  await new Promise(resolve => setTimeout(resolve, 1100));
  assert.equal(manager.size, 0);
  assert.equal(calls.length, 1);
});
