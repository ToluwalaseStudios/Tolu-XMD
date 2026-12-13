import test from "node:test";
import assert from "node:assert/strict";
import { runPollVote, runReact } from "../commands/omegatech-tools.js";

const originalFetch = globalThis.fetch;

function context(args, replies = []) {
  return {
    args,
    config: { prefix: "!" },
    reply: async value => replies.push(value),
    logger: { info() {}, error() {} }
  };
}

test("pollvote uses OmegaTech Rch endpoint and numeric option parameter", async () => {
  let requested;
  const replies = [];
  globalThis.fetch = async input => {
    requested = new URL(input);
    return new Response(JSON.stringify({
      success: true,
      data: { success: true, status: "completed" }
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const result = await runPollVote(context(
      "https://whatsapp.com/channel/CHANNEL/100 1", replies
    ));
    assert.equal(result.ok, true);
    assert.equal(result.completed, true);
    assert.equal(result.option, "1");
    assert.equal(requested.pathname, "/api/Fun/Rch");
    assert.equal(requested.searchParams.get("action"), "vote");
    assert.equal(requested.searchParams.get("url"), "https://whatsapp.com/channel/CHANNEL/100");
    assert.equal(requested.searchParams.get("option"), "1");
    assert.equal(requested.searchParams.get("version"), "v1");
    assert.match(replies[0], /POLL VOTE COMPLETED/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("pollvote never reports queued acceptance as completion", async () => {
  const replies = [];
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: true,
    data: { status: "Request accepted and is being processed" }
  }), { status: 200 });
  try {
    const result = await runPollVote(context(
      "https://whatsapp.com/channel/CHANNEL/100 2", replies
    ));
    assert.equal(result.ok, true);
    assert.equal(result.pending, true);
    assert.equal(result.completed, false);
    assert.match(replies[0], /has not confirmed/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("pollvote rejects invalid links and missing option text without calling API", async () => {
  let called = false;
  const replies = [];
  globalThis.fetch = async () => { called = true; throw new Error("must not call"); };
  try {
    for (const args of [
      "https://example.com/channel/CHANNEL/100 Option A",
      "https://whatsapp.com/channel/CHANNEL/100",
      "https://whatsapp.com/channel/CHANNEL/100 " + "x".repeat(121)
    ]) {
      const result = await runPollVote(context(args, replies));
      assert.equal(result.ok, false);
    }
    assert.equal(called, false);
    assert.equal(replies.length, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("react uses the documented retrying channel reaction endpoint", async () => {
  let requested;
  const replies = [];
  globalThis.fetch = async input => {
    requested = new URL(input);
    return new Response(JSON.stringify({
      success: true,
      data: { success: true, status: "completed", reacted: 2 }
    }), { status: 200 });
  };
  try {
    const result = await runReact(context(
      "https://whatsapp.com/channel/CHANNEL/100 🔥 ❤️", replies
    ));
    assert.equal(result.ok, true);
    assert.equal(result.completed, true);
    assert.equal(requested.pathname, "/api/Fun/Rch");
    assert.equal(requested.searchParams.get("action"), "react");
    assert.equal(requested.searchParams.get("emoji"), "🔥,❤️");
    assert.equal(requested.searchParams.get("version"), "v1");
    assert.match(replies[0], /REACTION COMPLETED/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("react never reports a queued request as completed", async () => {
  const replies = [];
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: true,
    data: { status: "queued" }
  }), { status: 200 });
  try {
    const result = await runReact(context(
      "https://whatsapp.com/channel/CHANNEL/100 🔥", replies
    ));
    assert.equal(result.ok, true);
    assert.equal(result.pending, true);
    assert.equal(result.completed, false);
    assert.match(replies[0], /mark it as done/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
