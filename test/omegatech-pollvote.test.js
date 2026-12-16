import test from "node:test";
import assert from "node:assert/strict";
import { runPollVote, runReact } from "../commands/omegatech-tools.js";

const originalFetch = globalThis.fetch;
function ctx(args, replies = []) {
  return {
    args,
    config: { prefix: "!" },
    reply: async value => replies.push(value),
    logger: { info() {}, error() {} }
  };
}

test("reaction calls documented OmegaTech wa-tool endpoint", async () => {
  let request;
  const replies = [];
  globalThis.fetch = async input => {
    request = new URL(input);
    return new Response(JSON.stringify({ success: true, message: "accepted" }), { status: 200 });
  };
  try {
    const result = await runReact(ctx("https://whatsapp.com/channel/CHANNEL/100 🔥 ❤️", replies));
    assert.equal(result.ok, true);
    assert.equal(request.origin, "https://api.omegatech.app");
    assert.equal(request.pathname, "/api/tools/wa-tool");
    assert.equal(request.searchParams.get("action"), "react");
    assert.equal(request.searchParams.get("url"), "https://whatsapp.com/channel/CHANNEL/100");
    assert.equal(request.searchParams.get("emoji"), "🔥,❤️");
    assert.match(replies[0], /REACTION REQUEST SENT/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("poll vote passes exact option text to documented OmegaTech endpoint", async () => {
  let request;
  const replies = [];
  globalThis.fetch = async input => {
    request = new URL(input);
    return new Response(JSON.stringify({ success: true, message: "accepted" }), { status: 200 });
  };
  try {
    const result = await runPollVote(ctx("https://whatsapp.com/channel/CHANNEL/100 Option two", replies));
    assert.equal(result.ok, true);
    assert.equal(request.pathname, "/api/tools/wa-tool");
    assert.equal(request.searchParams.get("action"), "vote");
    assert.equal(request.searchParams.get("url"), "https://whatsapp.com/channel/CHANNEL/100");
    assert.equal(request.searchParams.get("option"), "Option two");
    assert.equal(request.searchParams.has("pesan"), false);
    assert.match(replies[0], /POLL VOTE REQUEST SENT/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("both commands reject malformed channel links without contacting API", async () => {
  let called = false;
  const replies = [];
  globalThis.fetch = async () => {
    called = true;
    throw new Error("unexpected request");
  };
  try {
    assert.equal((await runReact(ctx("https://example.com/channel/X/1 🔥", replies))).ok, false);
    assert.equal((await runPollVote(ctx("https://example.com/channel/X/1 Option", replies))).ok, false);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
