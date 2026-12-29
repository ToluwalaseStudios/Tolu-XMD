import test from "node:test";
import assert from "node:assert/strict";
import { createDisappearingCommands } from "../commands/disappear-tools.js";
import { createAfterReadSendMessage } from "../lib/disappearing-settings.js";
import groupCommands from "../commands/group.js";

function makeContext({ args = "", jid = "2348000000000@s.whatsapp.net", groups = {}, owner = true } = {}) {
  const replies = [];
  const sent = [];
  const ctx = {
    args, jid, owner, config: { prefix: "!" },
    sock: {
      groupFetchAllParticipating: async () => groups,
      sendMessage: async (...values) => {
        sent.push(values);
        return { key: { id: "sent-id" } };
      }
    },
    reply: async value => { replies.push(String(value)); },
    logger: { warn() {} }
  };
  return { ctx, replies, sent };
}

test("groupjid searches groups privately and returns matching JID", async () => {
  const { ctx, replies, sent } = makeContext({
    args: "Biology",
    groups: {
      "120363111111111111-111@g.us": { subject: "UI Biology Class" },
      "120363222222222222-222@g.us": { subject: "UI Chemistry Class" }
    }
  });
  await groupCommands.find(item => item.name === "groupjid").run(ctx);
  assert.equal(replies.length, 1);
  assert.match(replies[0], /UI Biology Class/);
  assert.match(replies[0], /120363111111111111-111@g\.us/);
  assert.equal(sent.length, 0);
});

test("groupjid refuses to run inside a group chat", async () => {
  const { ctx, replies } = makeContext({ jid: "120363111111111111-111@g.us" });
  await groupCommands.find(item => item.name === "groupjid").run(ctx);
  assert.match(replies[0], /private DM/);
});

test("disappearchat saves a private bot-only group expiry rule", async () => {
  const groupJid = "120363111111111111-111@g.us";
  const timers = new Map();
  const commands = createDisappearingCommands({
    getTimer: async jid => timers.get(jid) || 0,
    setTimer: async (jid, seconds) => seconds ? timers.set(jid, seconds) : timers.delete(jid)
  });
  const { ctx, replies, sent } = makeContext({ args: groupJid + " 2s" });
  await commands.find(item => item.name === "disappearchat").run(ctx);
  assert.equal(timers.get(groupJid), 2);
  assert.equal(sent.length, 0);
  assert.match(replies[0], /attach it to each subsequent message/);
});

test("group outgoing messages receive after-reading metadata from the saved rule", async () => {
  const groupJid = "120363111111111111-111@g.us";
  const calls = [];
  const send = createAfterReadSendMessage(
    async (...args) => { calls.push(args); return { key: { id: "msg" } }; },
    async jid => jid === groupJid ? 2 : 0
  );

  await send(groupJid, { text: "group message" });
  assert.equal(calls[0][0], groupJid);
  assert.equal(calls[0][1].contextInfo.afterReadDuration, 2);
  assert.equal(calls[0][1].contextInfo.expiration, 0);
  assert.deepEqual(calls[0][1].contextInfo.disappearingMode, { initiator: 0, trigger: 1 });

  await send("someone@s.whatsapp.net", { text: "untimed message" });
  assert.equal(calls[1][1].contextInfo, undefined);
});

test("disappearchat can be disabled for a group", async () => {
  const groupJid = "120363111111111111-111@g.us";
  const timers = new Map([[groupJid, 2]]);
  const commands = createDisappearingCommands({
    setTimer: async (jid, seconds) => seconds ? timers.set(jid, seconds) : timers.delete(jid)
  });
  const { ctx } = makeContext({ args: groupJid + " off" });
  await commands.find(item => item.name === "disappearchat").run(ctx);
  assert.equal(timers.has(groupJid), false);
});
