import test from "node:test";
import assert from "node:assert/strict";
import commands from "../commands/disappear-tools.js";

const command = commands.find(item => item.name === "disappear");

function makeContext({ owner = true, jid = "owner@s.whatsapp.net", args = "" } = {}) {
  const sent = [];
  const replies = [];
  return {
    owner, jid, args, config: { prefix: "!" },
    sock: { sendMessage: async (...values) => { sent.push(values); return { key: { id: "sent-1" } }; } },
    reply: async value => replies.push(value),
    logger: { warn() {} }, sent, replies
  };
}

test("disappear sends a WhatsApp-supported 24-hour ephemeral text to the recipient", async () => {
  const ctx = makeContext({ args: "+2348012345678 24h Temporary hello" });
  await command.run(ctx);
  assert.deepEqual(ctx.sent, [[
    "2348012345678@s.whatsapp.net", { text: "Temporary hello" }, { ephemeralExpiration: 86400 }
  ]]);
  assert.match(ctx.replies[0], /24 hours/);
  assert.doesNotMatch(ctx.sent[0][1].text, /!disappear/);
});

test("disappear supports the WhatsApp 7-day and 90-day presets", async () => {
  for (const [duration, seconds] of [["7d", 604800], ["90d", 7776000]]) {
    const ctx = makeContext({ args: "2348012345678 " + duration + " Hello" });
    await command.run(ctx);
    assert.equal(ctx.sent[0][2].ephemeralExpiration, seconds);
  }
});

test("disappear rejects unsupported custom seconds and minutes instead of claiming they expire", async () => {
  for (const duration of ["30s", "10m", "2h", "2d"]) {
    const ctx = makeContext({ args: "2348012345678 " + duration + " Hello" });
    await command.run(ctx);
    assert.equal(ctx.sent.length, 0);
    assert.match(ctx.replies[0], /24h, 7d and 90d/);
  }
});

test("disappear refuses non-owner use", async () => {
  const ctx = makeContext({ owner: false, args: "2348012345678 24h Hello" });
  await command.run(ctx);
  assert.equal(ctx.sent.length, 0);
  assert.match(ctx.replies[0], /Owner-only/);
});

test("disappear refuses group control chats", async () => {
  const ctx = makeContext({ jid: "12345@g.us", args: "2348012345678 24h Hello" });
  await command.run(ctx);
  assert.equal(ctx.sent.length, 0);
  assert.match(ctx.replies[0], /private DM/);
});
