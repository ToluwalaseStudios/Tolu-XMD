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

test("disappear sends a 5-second ephemeral text to the recipient", async () => {
  const ctx = makeContext({ args: "+2348012345678 5s Temporary hello" });
  await command.run(ctx);
  assert.deepEqual(ctx.sent, [[
    "2348012345678@s.whatsapp.net", { text: "Temporary hello" }, { ephemeralExpiration: 5 }
  ]]);
  assert.match(ctx.replies[0], /5 second/);
  assert.doesNotMatch(ctx.sent[0][1].text, /!disappear/);
});

test("disappear accepts custom seconds, minutes, hours and days", async () => {
  for (const [duration, seconds] of [["30s", 30], ["2m", 120], ["1h", 3600], ["3d", 259200]]) {
    const ctx = makeContext({ args: "2348012345678 " + duration + " Hello" });
    await command.run(ctx);
    assert.equal(ctx.sent[0][2].ephemeralExpiration, seconds);
  }
});

test("disappear rejects malformed, zero and excessive durations", async () => {
  for (const duration of ["0s", "abc", "2w", "400d"]) {
    const ctx = makeContext({ args: "2348012345678 " + duration + " Hello" });
    await command.run(ctx);
    assert.equal(ctx.sent.length, 0);
    assert.match(ctx.replies[0], /Custom durations/);
  }
});

test("disappear refuses non-owner use", async () => {
  const ctx = makeContext({ owner: false, args: "2348012345678 5s Hello" });
  await command.run(ctx);
  assert.equal(ctx.sent.length, 0);
  assert.match(ctx.replies[0], /Owner-only/);
});

test("disappear refuses group control chats", async () => {
  const ctx = makeContext({ jid: "12345@g.us", args: "2348012345678 5s Hello" });
  await command.run(ctx);
  assert.equal(ctx.sent.length, 0);
  assert.match(ctx.replies[0], /private DM/);
});
