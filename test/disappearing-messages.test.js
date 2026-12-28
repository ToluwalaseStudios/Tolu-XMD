import test from "node:test";
import assert from "node:assert/strict";
import { createDisappearingCommands } from "../commands/disappear-tools.js";

const commands = createDisappearingCommands();
const command = commands.find(item => item.name === "disappear");

function makeContext({ owner = true, jid = "owner@s.whatsapp.net", args = "" } = {}) {
  const sent = [];
  const replies = [];
  return {
    owner, jid, args, config: { prefix: "!" },
    sock: { sendMessage: async (...values) => { sent.push(values); return { key: { id: "sent-1" } }; } },
    reply: async value => replies.push(value),
    logger: { warn() {} }, sent, replies, msg: null, getMessageByKey: () => null
  };
}

test("disappear sends a 5-second ephemeral text to a phone recipient", async () => {
  const ctx = makeContext({ args: "+2348012345678 5s Temporary hello" });
  await command.run(ctx);
  assert.deepEqual(ctx.sent, [[
    "2348012345678@s.whatsapp.net", { text: "Temporary hello" }, { ephemeralExpiration: 5 }
  ]]);
  assert.match(ctx.replies[0], /5 seconds/);
  assert.doesNotMatch(ctx.sent[0][1].text, /!disappear/);
});

test("disappear supports compound, spaced and long custom durations", async () => {
  const examples = [
    ["30s", 30],
    ["2m", 120],
    ["15m", 900],
    ["1h", 3600],
    ["1h30m", 5400],
    ["1h 30m", 5400],
    ["1d2h30m", 95400],
    ["365d", 31536000]
  ];
  for (const [duration, seconds] of examples) {
    const ctx = makeContext({ args: "2348012345678 " + duration + " Hello" });
    await command.run(ctx);
    assert.equal(ctx.sent[0]?.[2]?.ephemeralExpiration, seconds, duration);
  }
});

test("disappear can send a custom-timed message to a group JID", async () => {
  const groupJid = "120363111111111111-111@g.us";
  const ctx = makeContext({ args: groupJid + " 5s Group hello" });
  await command.run(ctx);
  assert.deepEqual(ctx.sent, [[groupJid, { text: "Group hello" }, { ephemeralExpiration: 5 }]]);
});

test("disappear rejects malformed, zero, duplicate-unit and excessive durations", async () => {
  for (const duration of ["0s", "abc", "2w", "1h1h", "400d"]) {
    const ctx = makeContext({ args: "2348012345678 " + duration + " Hello" });
    await command.run(ctx);
    assert.equal(ctx.sent.length, 0, duration);
    assert.match(ctx.replies[0], /Custom durations/);
  }
});

test("disappear requires message text after the duration", async () => {
  const ctx = makeContext({ args: "2348012345678 5s" });
  await command.run(ctx);
  assert.equal(ctx.sent.length, 0);
  assert.match(ctx.replies[0], /Custom durations/);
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


test("disappearmedia sends quoted ephemeral media to a group with a custom timer", async () => {
  const downloaded = [];
  const mediaCommands = createDisappearingCommands({
    downloadMedia: async (...args) => {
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
    args: "120363111111111111-111@g.us 1m30s Class photo"
  });
  ctx.msg = {
    message: {
      extendedTextMessage: {
        text: "!disappearmedia 120363111111111111-111@g.us 1m30s Class photo",
        contextInfo: { stanzaId: "media-1" }
      }
    }
  };
  ctx.getMessageByKey = key => key.id === "media-1" ? quoted : null;

  await mediaCommands.find(item => item.name === "disappearmedia").run(ctx);

  assert.equal(downloaded.length, 1);
  assert.equal(downloaded[0][0], quoted);
  assert.equal(downloaded[0][1], "buffer");
  assert.equal(ctx.sent.length, 1);
  assert.equal(ctx.sent[0][0], "120363111111111111-111@g.us");
  assert.equal(ctx.sent[0][1].mimetype, "image/jpeg");
  assert.equal(ctx.sent[0][1].caption, "Class photo");
  assert.equal(ctx.sent[0][1].image.toString(), "test image bytes");
  assert.equal(ctx.sent[0][2].ephemeralExpiration, 90);
});

test("disappearmedia can use the quotedMessage fallback when the message store has no copy", async () => {
  const mediaCommands = createDisappearingCommands({
    downloadMedia: async () => Buffer.from("fallback media")
  });
  const quotedMessage = {
    viewOnceMessageV2: {
      message: { videoMessage: { mimetype: "video/mp4", directPath: "/media/video" } }
    }
  };
  const ctx = makeContext({ args: "2348012345678 5s" });
  ctx.msg = {
    message: {
      extendedTextMessage: {
        contextInfo: {
          stanzaId: "old-media",
          quotedMessage
        }
      }
    }
  };
  ctx.getMessageByKey = () => null;

  await mediaCommands.find(item => item.name === "disappearmedia").run(ctx);

  assert.equal(ctx.sent.length, 1);
  assert.equal(ctx.sent[0][0], "2348012345678@s.whatsapp.net");
  assert.equal(ctx.sent[0][1].video.toString(), "fallback media");
  assert.equal(ctx.sent[0][1].mimetype, "video/mp4");
  assert.equal(ctx.sent[0][2].ephemeralExpiration, 5);
});
