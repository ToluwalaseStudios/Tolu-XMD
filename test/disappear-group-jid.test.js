import test from "node:test";
import assert from "node:assert/strict";
import disappearCommands from "../commands/disappear-tools.js";
import groupCommands from "../commands/group.js";

function makeContext({ args = "", jid = "2348000000000@s.whatsapp.net", groups = {}, owner = true } = {}) {
  const replies = [];
  const sent = [];
  const ctx = {
    args,
    jid,
    owner,
    config: { prefix: "!" },
    sock: {
      groupFetchAllParticipating: async () => groups,
      sendMessage: async (...values) => { sent.push(values); return {}; }
    },
    reply: async value => { replies.push(String(value)); },
    logger: { warn() {} }
  };
  return { ctx, replies, sent };
}

test("groupjid searches groups privately and returns the matching JID", async () => {
  const { ctx, replies, sent } = makeContext({
    args: "Biology",
    groups: {
      "120363111111111111-111@g.us": { subject: "UI Biology Class" },
      "120363222222222222-222@g.us": { subject: "UI Chemistry Class" }
    }
  });
  const command = groupCommands.find(item => item.name === "groupjid");
  await command.run(ctx);
  assert.equal(replies.length, 1);
  assert.match(replies[0], /UI Biology Class/);
  assert.match(replies[0], /120363111111111111-111@g\.us/);
  assert.equal(sent.length, 0);
});

test("groupjid refuses to run inside a group chat", async () => {
  const { ctx, replies } = makeContext({ jid: "120363111111111111-111@g.us" });
  const command = disappearCommands.find(item => item.name === "groupjid");
  await command.run(ctx);
  assert.match(replies[0], /private DM/);
});

test("disappearchat accepts a group JID while keeping the command in owner DM", async () => {
  const groupJid = "120363111111111111-111@g.us";
  const { ctx, replies, sent } = makeContext({
    args: groupJid + " 1d"
  });
  const command = disappearCommands.find(item => item.name === "disappearchat");
  await command.run(ctx);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], groupJid);
  assert.deepEqual(sent[0][1], { disappearingMessagesInChat: 86400 });
  assert.match(replies[0], /group 120363111111111111-111@g\.us/);
});

test("disappearchat still accepts phone numbers", async () => {
  const { ctx, sent } = makeContext({ args: "2348012345678 30m" });
  const command = disappearCommands.find(item => item.name === "disappearchat");
  await command.run(ctx);
  assert.equal(sent[0][0], "2348012345678@s.whatsapp.net");
  assert.deepEqual(sent[0][1], { disappearingMessagesInChat: 1800 });
});
