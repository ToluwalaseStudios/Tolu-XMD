import test from "node:test";
import assert from "node:assert/strict";
import disappearCommands from "../commands/disappear-tools.js";
import groupCommands from "../commands/group.js";

function makeContext({ args = "", jid = "2348000000000@s.whatsapp.net", groups = {}, owner = true, groupAdmin = true } = {}) {
  const replies = [];
  const sent = [];
  const ctx = {
    args, jid, owner, config: { prefix: "!" },
    sock: {
      user: { id: "2348000000000@s.whatsapp.net" },
      groupFetchAllParticipating: async () => groups,
      groupMetadata: async () => ({ participants: [
        { id: "2348000000000@s.whatsapp.net", admin: groupAdmin ? "admin" : null }
      ] }),
      sendMessage: async (...values) => { sent.push(values); return {}; }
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

test("disappearchat applies a supported timer to a group when the bot is admin", async () => {
  const groupJid = "120363111111111111-111@g.us";
  const { ctx, replies, sent } = makeContext({ args: groupJid + " 1d" });
  await disappearCommands.find(item => item.name === "disappearchat").run(ctx);
  assert.deepEqual(sent, [[groupJid, { disappearingMessagesInChat: 86400 }]]);
  assert.match(replies[0], /24 hours/);
});

test("disappearchat refuses group changes when the bot is not an admin", async () => {
  const groupJid = "120363111111111111-111@g.us";
  const { ctx, replies, sent } = makeContext({ args: groupJid + " 7d", groupAdmin: false });
  await disappearCommands.find(item => item.name === "disappearchat").run(ctx);
  assert.equal(sent.length, 0);
  assert.match(replies[0], /not a group admin/);
});

test("disappearchat accepts supported direct-chat timers", async () => {
  const { ctx, sent } = makeContext({ args: "2348012345678 7d" });
  await disappearCommands.find(item => item.name === "disappearchat").run(ctx);
  assert.deepEqual(sent[0], ["2348012345678@s.whatsapp.net", { disappearingMessagesInChat: 604800 }]);
});

test("disappearchat rejects unsupported custom durations", async () => {
  const { ctx, replies, sent } = makeContext({ args: "2348012345678 30m" });
  await disappearCommands.find(item => item.name === "disappearchat").run(ctx);
  assert.equal(sent.length, 0);
  assert.match(replies[0], /24h, 7d, 90d/);
});
