import test from "node:test";
import assert from "node:assert/strict";
import { createDisappearingCommands } from "../commands/disappear-tools.js";

function makeContext({ owner = true, jid = "owner@s.whatsapp.net", args = "", msg = null, getMessageByKey = () => null } = {}) {
  const sent = [];
  const replies = [];
  return {
    owner, jid, args, config: { prefix: "!" }, msg, getMessageByKey,
    sock: {
      sendMessage: async (...values) => { sent.push(values); return { key: { id: "sent-1" } }; },
      updateMediaMessage: async () => {}
    },
    reply: async value => replies.push(value),
    logger: { warn() {} }, sent, replies
  };
}

function createCommands({ timers = new Map(), downloadedMedia } = {}) {
  return createDisappearingCommands({
    getTimer: async jid => timers.get(jid) || 0,
    setTimer: async (jid, seconds) => {
      if (seconds === 0) timers.delete(jid);
      else timers.set(jid, seconds);
    },
    downloadMedia: downloadedMedia || (async () => Buffer.from("test media"))
  });
}

test("disappear sends a 5-second After Reading message to the recipient", async () => {
  const commands = createCommands();
  const ctx = makeContext({ args: "+2348012345678 5s Temporary hello" });
  await commands.find(item => item.name === "disappear").run(ctx);

  assert.equal(ctx.sent.length, 1);
  assert.equal(ctx.sent[0][0], "2348012345678@s.whatsapp.net");
  assert.equal(ctx.sent[0][1].text, "Temporary hello");
  assert.equal(ctx.sent[0][1].contextInfo.afterReadDuration, 5);
  assert.equal(ctx.sent[0][2], undefined);
  assert.doesNotMatch(ctx.sent[0][1].text, /!disappear/);
  assert.match(ctx.replies[0], /5 seconds/);
});

test("disappear supports combined durations", async () => {
  const examples = [
    ["30s", 30], ["2m", 120], ["15m", 900], ["1h", 3600],
    ["1h30m", 5400], ["1h 30m", 5400], ["1d2h30m", 95400], ["365d", 31536000]
  ];
  for (const [duration, seconds] of examples) {
    const commands = createCommands();
    const ctx = makeContext({ args: "2348012345678 " + duration + " Hello" });
    await commands.find(item => item.name === "disappear").run(ctx);
    assert.equal(ctx.sent[0]?.[1]?.contextInfo?.afterReadDuration, seconds, duration);
  }
});

test("disappear supports group JIDs and sends only to the target group", async () => {
  const groupJid = "120363111111111111-111@g.us";
  const commands = createCommands();
  const ctx = makeContext({ args: groupJid + " 5s Group hello" });
  await commands.find(item => item.name === "disappear").run(ctx);
  assert.equal(ctx.sent[0][0], groupJid);
  assert.equal(ctx.sent[0][1].contextInfo.afterReadDuration, 5);
  assert.doesNotMatch(ctx.sent[0][1].text, /!disappear/);
});

test("disappear rejects malformed, zero, duplicate-unit and excessive durations", async () => {
  for (const duration of ["0s", "abc", "2w", "1h1h", "400d"]) {
    const commands = createCommands();
    const ctx = makeContext({ args: "2348012345678 " + duration + " Hello" });
    await commands.find(item => item.name === "disappear").run(ctx);
    assert.equal(ctx.sent.length, 0, duration);
    assert.match(ctx.replies[0], /After-reading durations/);
  }
});

test("disappear requires message text after the duration", async () => {
  const commands = createCommands();
  const ctx = makeContext({ args: "2348012345678 5s" });
  await commands.find(item => item.name === "disappear").run(ctx);
  assert.equal(ctx.sent.length, 0);
});

test("disappear refuses non-owner use and group control chats", async () => {
  const commands = createCommands();
  const nonOwner = makeContext({ owner: false, args: "2348012345678 5s Hello" });
  await commands.find(item => item.name === "disappear").run(nonOwner);
  assert.equal(nonOwner.sent.length, 0);
  assert.match(nonOwner.replies[0], /Owner-only/);

  const groupControl = makeContext({ jid: "12345@g.us", args: "2348012345678 5s Hello" });
  await commands.find(item => item.name === "disappear").run(groupControl);
  assert.equal(groupControl.sent.length, 0);
  assert.match(groupControl.replies[0], /private DM/);
});

test("disappearchat stores an After Reading rule without changing WhatsApp chat settings", async () => {
  const timers = new Map();
  const commands = createCommands({ timers });
  const groupJid = "120363111111111111-111@g.us";
  const ctx = makeContext({ args: groupJid + " 5s" });
  await commands.find(item => item.name === "disappearchat").run(ctx);

  assert.equal(timers.get(groupJid), 5);
  assert.equal(ctx.sent.length, 0);
  assert.match(ctx.replies[0], /subsequent messages sent by Toluwalase XMD/);
});

test("disappearchat turns the selected chat rule off", async () => {
  const timers = new Map([["2348012345678@s.whatsapp.net", 30]]);
  const commands = createCommands({ timers });
  const ctx = makeContext({ args: "2348012345678 off" });
  await commands.find(item => item.name === "disappearchat").run(ctx);

  assert.equal(timers.has("2348012345678@s.whatsapp.net"), false);
  assert.match(ctx.replies[0], /OFF/);
});

test("disappearchat refuses non-owner and invalid durations", async () => {
  const commands = createCommands();
  const nonOwner = makeContext({ owner: false, args: "2348012345678 5s" });
  await commands.find(item => item.name === "disappearchat").run(nonOwner);
  assert.equal(nonOwner.sent.length, 0);

  const invalid = makeContext({ args: "2348012345678 0s" });
  await commands.find(item => item.name === "disappearchat").run(invalid);
  assert.equal(invalid.sent.length, 0);
  assert.match(invalid.replies[0], /After-reading durations/);
});

test("disappearmedia adds After Reading metadata to quoted image payload", async () => {
  const downloaded = [];
  const commands = createCommands({
    downloadedMedia: async (...args) => {
      downloaded.push(args);
      return Buffer.from("test image bytes");
    }
  });
  const quoted = {
    key: { remoteJid: "owner@s.whatsapp.net", id: "media-1", fromMe: false },
    message: {
      ephemeralMessage: {
        message: { imageMessage: { mimetype: "image/jpeg", directPath: "/media/test" } }
      }
    }
  };
  const ctx = makeContext({
    args: "120363111111111111-111@g.us 1m30s Class photo",
    msg: {
      message: {
        extendedTextMessage: {
          text: "!disappearmedia 120363111111111111-111@g.us 1m30s Class photo",
          contextInfo: { stanzaId: "media-1" }
        }
      }
    },
    getMessageByKey: key => key.id === "media-1" ? quoted : null
  });

  await commands.find(item => item.name === "disappearmedia").run(ctx);

  assert.equal(downloaded.length, 1);
  assert.equal(downloaded[0][0], quoted);
  assert.equal(downloaded[0][1], "buffer");
  assert.equal(ctx.sent.length, 1);
  assert.equal(ctx.sent[0][0], "120363111111111111-111@g.us");
  assert.equal(ctx.sent[0][1].mimetype, "image/jpeg");
  assert.equal(ctx.sent[0][1].caption, "Class photo");
  assert.equal(ctx.sent[0][1].image.toString(), "test image bytes");
  assert.equal(ctx.sent[0][1].contextInfo.afterReadDuration, 90);
  assert.equal(ctx.sent[0][2], undefined);
});

test("disappearmedia supports quotedMessage fallback when the message store has no copy", async () => {
  const commands = createCommands();
  const quotedMessage = {
    viewOnceMessageV2: {
      message: { videoMessage: { mimetype: "video/mp4", directPath: "/media/video" } }
    }
  };
  const ctx = makeContext({
    args: "2348012345678 5s",
    msg: {
      message: {
        extendedTextMessage: {
          contextInfo: { stanzaId: "old-media", quotedMessage }
        }
      }
    }
  });

  await commands.find(item => item.name === "disappearmedia").run(ctx);
  assert.equal(ctx.sent.length, 1);
  assert.equal(ctx.sent[0][0], "2348012345678@s.whatsapp.net");
  assert.equal(ctx.sent[0][1].video.toString(), "test media");
  assert.equal(ctx.sent[0][1].mimetype, "video/mp4");
  assert.equal(ctx.sent[0][1].contextInfo.afterReadDuration, 5);
});
