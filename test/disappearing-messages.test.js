import test from "node:test";
import assert from "node:assert/strict";
import { createDisappearingCommands } from "../commands/disappear-tools.js";

function makeContext({
  owner = true,
  jid = "owner@s.whatsapp.net",
  args = "",
  msg = null,
  getMessageByKey = () => null
} = {}) {
  const sent = [];
  const replies = [];
  return {
    owner, jid, args, config: { prefix: "!" }, msg, getMessageByKey,
    sock: {
      sendMessage: async (...values) => {
        sent.push(values);
        return { key: { id: "sent-1" } };
      },
      updateMediaMessage: async () => {}
    },
    reply: async value => replies.push(String(value)),
    logger: { warn() {} },
    sent,
    replies
  };
}

function createCommands(downloadMedia) {
  return createDisappearingCommands({
    downloadMedia: downloadMedia || (async () => Buffer.from("test media"))
  });
}

test("disappear sends a one-off message using WhatsApp's native 24-hour expiry option", async () => {
  const ctx = makeContext({ args: "+2348012345678 24h Temporary hello" });
  await createCommands().find(item => item.name === "disappear").run(ctx);

  assert.equal(ctx.sent.length, 1);
  assert.equal(ctx.sent[0][0], "2348012345678@s.whatsapp.net");
  assert.deepEqual(ctx.sent[0][1], { text: "Temporary hello" });
  assert.deepEqual(ctx.sent[0][2], { ephemeralExpiration: 86400 });
  assert.doesNotMatch(ctx.sent[0][1].text, /!disappear/);
  assert.match(ctx.replies[0], /24 hours/);
});

test("disappear accepts only WhatsApp's documented 24-hour, 7-day and 90-day timers", async () => {
  const examples = [
    ["24h", 86400], ["1d", 86400], ["24 hours", 86400],
    ["7d", 604800], ["7 days", 604800], ["90d", 7776000], ["90 days", 7776000]
  ];
  for (const [duration, seconds] of examples) {
    const ctx = makeContext({ args: "2348012345678 " + duration + " Hello" });
    await createCommands().find(item => item.name === "disappear").run(ctx);
    assert.equal(ctx.sent[0]?.[2]?.ephemeralExpiration, seconds, duration);
  }
});

test("disappear rejects unsupported custom seconds and minutes", async () => {
  for (const duration of ["1s", "2s", "5s", "50m", "1h", "1d2h", "0s", "abc"]) {
    const ctx = makeContext({ args: "2348012345678 " + duration + " Hello" });
    await createCommands().find(item => item.name === "disappear").run(ctx);
    assert.equal(ctx.sent.length, 0, duration);
    assert.match(ctx.replies[0], /documented disappearing-message timers/);
  }
});

test("disappear supports group JIDs without forwarding the owner's control command", async () => {
  const groupJid = "120363111111111111-111@g.us";
  const ctx = makeContext({ args: groupJid + " 7d Group hello" });
  await createCommands().find(item => item.name === "disappear").run(ctx);
  assert.equal(ctx.sent[0][0], groupJid);
  assert.deepEqual(ctx.sent[0][2], { ephemeralExpiration: 604800 });
  assert.doesNotMatch(ctx.sent[0][1].text, /!disappear/);
});

test("disappear requires message text after the duration", async () => {
  const ctx = makeContext({ args: "2348012345678 24h" });
  await createCommands().find(item => item.name === "disappear").run(ctx);
  assert.equal(ctx.sent.length, 0);
});

test("disappear refuses non-owner use and group control chats", async () => {
  const nonOwner = makeContext({ owner: false, args: "2348012345678 24h Hello" });
  await createCommands().find(item => item.name === "disappear").run(nonOwner);
  assert.equal(nonOwner.sent.length, 0);
  assert.match(nonOwner.replies[0], /Owner-only/);

  const groupControl = makeContext({ jid: "12345@g.us", args: "2348012345678 24h Hello" });
  await createCommands().find(item => item.name === "disappear").run(groupControl);
  assert.equal(groupControl.sent.length, 0);
  assert.match(groupControl.replies[0], /private DM/);
});

test("disappearchat changes WhatsApp's native chat timer for all participants", async () => {
  const groupJid = "120363111111111111-111@g.us";
  const ctx = makeContext({ args: groupJid + " 7d" });
  await createCommands().find(item => item.name === "disappearchat").run(ctx);

  assert.equal(ctx.sent.length, 1);
  assert.equal(ctx.sent[0][0], groupJid);
  assert.deepEqual(ctx.sent[0][1], { disappearingMessagesInChat: 604800 });
  assert.match(ctx.replies[0], /new messages from everyone/);
  assert.match(ctx.replies[0], /system notice/);
});

test("disappearchat turns the native chat timer off", async () => {
  const ctx = makeContext({ args: "2348012345678 off" });
  await createCommands().find(item => item.name === "disappearchat").run(ctx);
  assert.deepEqual(ctx.sent[0], [
    "2348012345678@s.whatsapp.net",
    { disappearingMessagesInChat: false }
  ]);
  assert.match(ctx.replies[0], /OFF/);
});

test("disappearchat refuses non-owner and unsupported durations", async () => {
  const nonOwner = makeContext({ owner: false, args: "2348012345678 7d" });
  await createCommands().find(item => item.name === "disappearchat").run(nonOwner);
  assert.equal(nonOwner.sent.length, 0);

  const invalid = makeContext({ args: "2348012345678 50m" });
  await createCommands().find(item => item.name === "disappearchat").run(invalid);
  assert.equal(invalid.sent.length, 0);
  assert.match(invalid.replies[0], /Unsupported WhatsApp timer/);
});

test("disappearchat reports WhatsApp permission errors instead of claiming success", async () => {
  const ctx = makeContext({ args: "120363111111111111-111@g.us 24h" });
  ctx.sock.sendMessage = async () => { throw new Error("not an admin"); };
  await createCommands().find(item => item.name === "disappearchat").run(ctx);
  assert.match(ctx.replies[0], /WhatsApp rejected the chat-timer change/);
});

test("disappearmedia sends replied-to image with the native 24-hour expiry option", async () => {
  const downloaded = [];
  const quoted = {
    key: { remoteJid: "owner@s.whatsapp.net", id: "media-1", fromMe: false },
    message: {
      ephemeralMessage: {
        message: { imageMessage: { mimetype: "image/jpeg", directPath: "/media/test" } }
      }
    }
  };
  const ctx = makeContext({
    args: "120363111111111111-111@g.us 24h Class photo",
    msg: {
      message: {
        extendedTextMessage: {
          text: "!disappearmedia 120363111111111111-111@g.us 24h Class photo",
          contextInfo: { stanzaId: "media-1" }
        }
      }
    },
    getMessageByKey: key => key.id === "media-1" ? quoted : null
  });
  await createCommands(async (...args) => {
    downloaded.push(args);
    return Buffer.from("test image bytes");
  }).find(item => item.name === "disappearmedia").run(ctx);

  assert.equal(downloaded.length, 1);
  assert.equal(downloaded[0][0], quoted);
  assert.equal(downloaded[0][1], "buffer");
  assert.equal(ctx.sent.length, 1);
  assert.equal(ctx.sent[0][0], "120363111111111111-111@g.us");
  assert.equal(ctx.sent[0][1].mimetype, "image/jpeg");
  assert.equal(ctx.sent[0][1].caption, "Class photo");
  assert.equal(ctx.sent[0][1].image.toString(), "test image bytes");
  assert.deepEqual(ctx.sent[0][2], { ephemeralExpiration: 86400 });
});

test("disappearmedia supports quotedMessage fallback when the message store has no copy", async () => {
  const quotedMessage = {
    viewOnceMessageV2: {
      message: { videoMessage: { mimetype: "video/mp4", directPath: "/media/video" } }
    }
  };
  const ctx = makeContext({
    args: "2348012345678 7d",
    msg: {
      message: {
        extendedTextMessage: {
          contextInfo: { stanzaId: "old-media", quotedMessage }
        }
      }
    }
  });

  await createCommands().find(item => item.name === "disappearmedia").run(ctx);
  assert.equal(ctx.sent.length, 1);
  assert.equal(ctx.sent[0][0], "2348012345678@s.whatsapp.net");
  assert.equal(ctx.sent[0][1].video.toString(), "test media");
  assert.equal(ctx.sent[0][1].mimetype, "video/mp4");
  assert.deepEqual(ctx.sent[0][2], { ephemeralExpiration: 604800 });
});
