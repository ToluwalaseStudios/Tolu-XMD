import test from "node:test";
import assert from "node:assert/strict";
import commands from "../commands/general.js";

const command = commands.find(item => item.name === "disappear");

function makeContext({ owner = true, jid = "owner@s.whatsapp.net", args = "" } = {}) {
  const sent = [];
  const replies = [];
  return {
    owner,
    jid,
    args,
    config: { prefix: "!" },
    sock: { sendMessage: async (...values) => { sent.push(values); return { key: { id: "sent-1" } }; } },
    reply: async value => replies.push(value),
    logger: { warn() {} },
    sent,
    replies
  };
}

test("custom expiry sends only the requested message to the target with Baileys ephemeralExpiration", async () => {
  const ctx = makeContext({ args: "+2348012345678 30s Temporary hello" });
  await command.run(ctx);
  assert.deepEqual(ctx.sent, [[
    "2348012345678@s.whatsapp.net",
    { text: "Temporary hello" },
    { ephemeralExpiration: 30 }
  ]]);
  assert.equal(ctx.replies.length, 1);
  assert.match(ctx.replies[0], /30s expiry/);
  assert.doesNotMatch(ctx.sent[0][1].text, /!disappear/);
});

test("command refuses non-owner use", async () => {
  const ctx = makeContext({ owner: false, args: "2348012345678 30s Hello" });
  await command.run(ctx);
  assert.equal(ctx.sent.length, 0);
  assert.match(ctx.replies[0], /Only the bot owner/);
});

test("command refuses group control chats so command text stays out of target groups", async () => {
  const ctx = makeContext({ jid: "12345@g.us", args: "2348012345678 30s Hello" });
  await command.run(ctx);
  assert.equal(ctx.sent.length, 0);
  assert.match(ctx.replies[0], /private chat/);
});

test("custom expiry validates the 1-second to 30-day range", async () => {
  for (const args of [
    "2348012345678 0s Hello",
    "2348012345678 31d Hello",
    "2348012345678 10x Hello",
    "2348012345678 10m"
  ]) {
    const ctx = makeContext({ args });
    await command.run(ctx);
    assert.equal(ctx.sent.length, 0);
    assert.equal(ctx.replies.length, 1);
  }
});
