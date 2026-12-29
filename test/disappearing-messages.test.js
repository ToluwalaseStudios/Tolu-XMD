import test from "node:test";
import assert from "node:assert/strict";
import { createDisappearingCommands } from "../commands/disappear-tools.js";
import { createAfterReadSendMessage } from "../lib/disappearing-settings.js";

function makeContext({ owner = true, jid = "owner@s.whatsapp.net", args = "", msg = null, getMessageByKey = () => null } = {}) {
  const sent = [];
  const replies = [];
  return {
    owner, jid, args, config: { prefix: "!" }, msg, getMessageByKey,
    sock: {
      sendMessage: async (...values) => { sent.push(values); return { key: { id: "sent-1" }, message: {} }; },
      updateMediaMessage: async () => {}
    },
    reply: async value => replies.push(String(value)),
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

test("disappear sends one text message with after-reading metadata", async () => {
  const ctx = makeContext({ args: "+2348012345678 5s Temporary hello" });
  await createCommands().find(item => item.name === "disappear").run(ctx);

  assert.equal(ctx.sent.length, 1);
  assert.equal(ctx.sent[0][0], "2348012345678@s.whatsapp.net");
  assert.deepEqual(ctx.sent[0][1], { text: "Temporary hello" });
  const info = ctx.sent[0][1].contextInfo;
  assert.equal(info.afterReadDuration, 5);
  assert.equal(info.expiration, 0);
  assert.deepEqual(info.disappearingMode, { initiator: 0, trigger: 1 });
  assert.ok(Number.isSafeInteger(info.ephemeralSettingTimestamp));
  assert.equal(ctx.sent[0][2], undefined);
  assert.match(ctx.replies[0], /after each recipient reads it/);
});

test("disappear accepts 1s, 2s, 5s, 50m, combined units and days", async () => {
  const examples = [
    ["1s", 1], ["2s", 2], ["5s", 5], ["30s", 30], ["50m", 3000],
    ["2m", 120], ["1h", 3600], ["1h30m", 5400], ["1d2h30m", 95400], ["365d", 31536000]
  ];
  for (const [duration, seconds] of examples) {
    const ctx = makeContext({ args: "2348012345678 " + duration + " Hello" });
    await createCommands().find(item => item.name === "disappear").run(ctx);
    assert.equal(ctx.sent[0]?.[1]?.contextInfo?.afterReadDuration, seconds, duration);
    assert.equal(ctx.sent[0]?.[1]?.contextInfo?.expiration, 0, duration);
  }
});

test("disappear supports group JIDs", async () => {
  const groupJid = "120363111111111111-111@g.us";
  const ctx = makeContext({ args: groupJid + " 2s Group hello" });
  await createCommands().find(item => item.name === "disappear").run(ctx);
  assert.equal(ctx.sent[0][0], groupJid);
  assert.equal(ctx.sent[0][1].contextInfo.afterReadDuration, 2);
  assert.deepEqual(ctx.sent[0][1].contextInfo.disappearingMode, { initiator: 0, trigger: 1 });
});

test("disappear rejects malformed, zero, duplicate-unit and excessive durations", async () => {
  for (const duration of ["0s", "abc", "2w", "1h1h", "400d"]) {
    const ctx = makeContext({ args: "2348012345678 " + duration + " Hello" });
    await createCommands().find(item => item.name === "disappear").run(ctx);
    assert.equal(ctx.sent.length, 0, duration);
    assert.match(ctx.replies[0], /After-reading expiry/);
  }
});

test("disappear refuses non-owner use and group control chats", async () => {
  const nonOwner = makeContext({ owner: false, args: "2348012345678 5s Hello" });
  await createCommands().find(item => item.name === "disappear").run(nonOwner);
  assert.equal(nonOwner.sent.length, 0);
  assert.match(nonOwner.replies[0], /Owner-only/);

  const groupControl = makeContext({ jid: "12345@g.us", args: "2348012345678 5s Hello" });
  await createCommands().find(item => item.name === "disappear").run(groupControl);
  assert.equal(groupControl.sent.length, 0);
  assert.match(groupControl.replies[0], /private DM/);
});

test("disappearchat stores a per-message TTL rule without changing native chat settings", async () => {
  const timers = new Map();
  const ctx = makeContext({ args: "120363111111111111-111@g.us 50m" });
  await createCommands({ timers }).find(item => item.name === "disappearchat").run(ctx);
  assert.equal(timers.get("120363111111111111-111@g.us"), 3000);
  assert.equal(ctx.sent.length, 0);
  assert.match(ctx.replies[0], /new messages sent by Toluwalase XMD/);
});

test("disappearchat can be disabled", async () => {
  const timers = new Map([["2348012345678@s.whatsapp.net", 30]]);
  const ctx = makeContext({ args: "2348012345678 off" });
  await createCommands({ timers }).find(item => item.name === "disappearchat").run(ctx);
  assert.equal(timers.has("2348012345678@s.whatsapp.net"), false);
  assert.match(ctx.replies[0], /OFF/);
});

test("disappearchat refuses invalid durations", async () => {
  const ctx = makeContext({ args: "2348012345678 0s" });
  await createCommands().find(item => item.name === "disappearchat").run(ctx);
  assert.equal(ctx.sent.length, 0);
  assert.match(ctx.replies[0], /After-reading expiry/);
});

test("disappearmedia sends quoted media with after-reading metadata", async () => {
  const quoted = {
    key: { remoteJid: "owner@s.whatsapp.net", id: "media-1", fromMe: false },
    message: {
      ephemeralMessage: {
        message: { imageMessage: { mimetype: "image/jpeg", directPath: "/media/test" } }
      }
    }
  };
  const ctx = makeContext({
    args: "120363111111111111-111@g.us 50m Class photo",
    msg: {
      message: {
        extendedTextMessage: {
          text: "!disappearmedia 120363111111111111-111@g.us 50m Class photo",
          contextInfo: { stanzaId: "media-1" }
        }
      }
    },
    getMessageByKey: key => key.id === "media-1" ? quoted : null
  });
  await createCommands().find(item => item.name === "disappearmedia").run(ctx);
  assert.equal(ctx.sent.length, 1);
  assert.equal(ctx.sent[0][0], "120363111111111111-111@g.us");
  assert.equal(ctx.sent[0][1].caption, "Class photo");
  assert.equal(ctx.sent[0][1].image.toString(), "test media");
  assert.equal(ctx.sent[0][1].contextInfo.afterReadDuration, 3000);
  assert.equal(ctx.sent[0][1].contextInfo.expiration, 0);
  assert.deepEqual(ctx.sent[0][1].contextInfo.disappearingMode, { initiator: 0, trigger: 1 });
  assert.equal(ctx.sent[0][2], undefined);
});

test("chat-wide wrapper adds after-reading metadata to bot messages in the selected chat", async () => {
  const calls = [];
  const original = async (...args) => { calls.push(args); return { key: { id: "x" } }; };
  const wrapped = createAfterReadSendMessage(original, async jid => jid === "group@g.us" ? 50 : 0);
  await wrapped("group@g.us", { text: "bot message" }, { quoted: { key: { id: "q" } } });
  assert.equal(calls[0][1].contextInfo.afterReadDuration, 50);
  assert.equal(calls[0][1].contextInfo.expiration, 0);
  assert.equal(calls[0][1].contextInfo.ephemeralSettingTimestamp > 0, true);
  assert.deepEqual(calls[0][1].contextInfo.disappearingMode, { initiator: 0, trigger: 1 });
  assert.equal(calls[0][2].quoted.key.id, "q");

  await wrapped("other@s.whatsapp.net", { text: "ordinary" });
  assert.equal(calls[1][1].contextInfo, undefined);

  await wrapped("group@g.us", { delete: { remoteJid: "group@g.us", id: "x" } });
  assert.ok(calls[2][1].delete);
  assert.equal(calls[2][1].contextInfo, undefined);

  await wrapped("group@g.us", { text: "explicit" }, { ephemeralExpiration: 120 });
  assert.equal(calls[3][1].contextInfo, undefined);
  assert.equal(calls[3][2].ephemeralExpiration, 120);
});

test("chat-wide wrapper skips native timer and protocol operations", async () => {
  const calls = [];
  const wrapped = createAfterReadSendMessage(async (...args) => { calls.push(args); return {}; }, async () => 5);
  await wrapped("group@g.us", { disappearingMessagesInChat: 86400 });
  assert.equal(calls[0][1].contextInfo, undefined);
  assert.equal(calls[0][2], undefined);
});
