import test from "node:test";
import assert from "node:assert/strict";
import { runPollVote } from "../commands/omegatech-tools.js";

const originalFetch = globalThis.fetch;

test("pollvote sends the documented OmegaTech vote parameters", async () => {
  let requested;
  const replies = [];
  globalThis.fetch = async input => {
    requested = new URL(input);
    return new Response(JSON.stringify({
      success: true,
      data: {
        action: "vote",
        option: "2",
        status: "Queued",
        delivered: true,
        success: true,
        workers: { total: 3, success: 0, queued: 1, failed: 2 }
      }
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const result = await runPollVote({
      args: "https://whatsapp.com/channel/CHANNEL/100 2",
      config: { prefix: "!" },
      reply: async value => replies.push(value),
      logger: { info() {}, error() {} }
    });
    assert.equal(result.ok, true);
    assert.equal(result.option, 2);
    assert.equal(requested.pathname, "/api/Fun/Rch");
    assert.equal(requested.searchParams.get("action"), "vote");
    assert.equal(requested.searchParams.get("url"), "https://whatsapp.com/channel/CHANNEL/100");
    assert.equal(requested.searchParams.get("version"), "v1");
    assert.equal(requested.searchParams.get("option"), "2");
    assert.match(replies[0], /Queued/);
    assert.match(replies[0], /does not guarantee/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("pollvote rejects invalid links and option values without calling the API", async () => {
  let called = false;
  const replies = [];
  globalThis.fetch = async () => { called = true; throw new Error("must not call"); };
  try {
    for (const args of [
      "https://example.com/channel/CHANNEL/100 1",
      "https://whatsapp.com/channel/CHANNEL/100 0",
      "https://whatsapp.com/channel/CHANNEL/100 13",
      "https://whatsapp.com/channel/CHANNEL/100 1 extra"
    ]) {
      const result = await runPollVote({
        args,
        config: { prefix: "!" },
        reply: async value => replies.push(value),
        logger: { info() {}, error() {} }
      });
      assert.equal(result.ok, false);
    }
    assert.equal(called, false);
    assert.equal(replies.length, 4);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
