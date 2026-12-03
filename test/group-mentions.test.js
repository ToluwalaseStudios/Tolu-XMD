import test from "node:test";
import assert from "node:assert/strict";

import path from "node:path";
import groupCommands from "../commands/group.js";
import { loadCommands, resolveCommandInput } from "../handlers/command-loader.js";

const tagAll = groupCommands.find(command => command.name === "tagall");

function createContext({ jid = "120363000000000000@g.us", args = "", message, cachedQuote, sendError, groupSize = 10, participants = [{ id: "2348012345678@s.whatsapp.net" }], senderJid = "2348012345678@s.whatsapp.net", botJid = "2348000000000@s.whatsapp.net", metadataError } = {}) {
  const sent = [];
  const replies = [];
  const ctx = {
    jid,
    args,
    senderJid,
    msg: { key: { remoteJid: jid, id: "command-message" }, message: message || { conversation: "!tagall" } },
    config: { prefix: "!" },
    getMessageByKey: key => {
      assert.equal(key.remoteJid, jid);
      return cachedQuote || null;
    },
    sock: {
      user: { id: botJid },
      groupMetadata: async () => {
        if (metadataError) throw metadataError;
        return { size: groupSize, participants };
      },
      sendMessage: async (...values) => {
        if (sendError) throw sendError;
        sent.push(values);
        return { key: { id: "sent-message" } };
      }
    },
    reply: async value => replies.push(value)
  };
  return { ctx, sent, replies };
}

test("tagall is registered with short and natural aliases", () => {
  assert.ok(tagAll);
  for (const alias of ["all", "tag all", "everyone", "mentionall"]) {
    assert.ok(tagAll.aliases.includes(alias), "missing alias " + alias);
  }
});

test("tagall sends compact text with individual mention metadata and no visible member list", async () => {
  const participants = [
    { id: "2348011111111@s.whatsapp.net" },
    { id: "2348022222222@s.whatsapp.net" },
    { id: "2348033333333@s.whatsapp.net" }
  ];
  const { ctx, sent } = createContext({ args: "Meeting starts at 5 PM.", participants });

  await tagAll.run(ctx);

  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], ctx.jid);
  assert.deepEqual(sent[0][1], {
    text: "@all Meeting starts at 5 PM.",
    mentions: participants.map(item => item.id)
  });
  assert.deepEqual(sent[0][2], {});
  assert.equal(sent[0][1].text.includes("2348"), false);
});

test("tagall allows a non-admin to tag every participant in a 1,500-member group without bot-admin status", async () => {
  const participants = Array.from({ length: 1500 }, (_, index) => ({
    id: String(2348000000000 + index) + "@s.whatsapp.net",
    admin: null
  }));
  const { ctx, sent, replies } = createContext({
    groupSize: 1500,
    participants,
    botJid: "2348999999999@s.whatsapp.net"
  });
  await tagAll.run(ctx);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][1].text, "@all");
  assert.equal(sent[0][1].mentions.length, 1500);
  assert.deepEqual(replies, []);
});

test("tagall deduplicates participant JIDs and supports LID identifiers", async () => {
  const { ctx, sent } = createContext({
    participants: [
      { id: "2348012345678@s.whatsapp.net", lid: "123456789@lid" },
      { id: "2348012345678@s.whatsapp.net" }
    ]
  });
  await tagAll.run(ctx);
  assert.deepEqual(sent[0][1].mentions, [
    "2348012345678@s.whatsapp.net",
    "123456789@lid"
  ]);
});

test("tagall does not send if the group member list is empty", async () => {
  const { ctx, sent, replies } = createContext({ participants: [] });
  await tagAll.run(ctx);
  assert.equal(sent.length, 0);
  assert.match(replies[0], /couldn't retrieve the group members/i);
});

test("tagall replying to a message uses one native @all and quotes the original", async () => {
  const original = {
    key: {
      remoteJid: "120363000000000000@g.us",
      id: "original-message",
      participant: "2348012345678@s.whatsapp.net",
      fromMe: false
    },
    message: { conversation: "The meeting has moved to 5 PM." }
  };
  const { ctx, sent } = createContext({
    message: {
      extendedTextMessage: {
        text: "!tagall",
        contextInfo: {
          stanzaId: "original-message",
          participant: "2348012345678@s.whatsapp.net",
          quotedMessage: { conversation: "The meeting has moved to 5 PM." }
        }
      }
    },
    cachedQuote: original
  });

  await tagAll.run(ctx);

  assert.equal(sent.length, 1);
  assert.equal(sent[0][1].text, "@all");
  assert.equal(sent[0][1].mentionAll, true);
  assert.equal(sent[0][2].quoted, original);
});

test("tagall can include extra text while replying to a message", async () => {
  const original = {
    key: { remoteJid: "120363000000000000@g.us", id: "original-message", fromMe: false },
    message: { conversation: "Original announcement" }
  };
  const { ctx, sent } = createContext({
    args: "Please confirm you have seen this.",
    message: {
      extendedTextMessage: {
        text: "!tagall Please confirm you have seen this.",
        contextInfo: {
          stanzaId: "original-message",
          quotedMessage: { conversation: "Original announcement" }
        }
      }
    },
    cachedQuote: original
  });

  await tagAll.run(ctx);

  assert.equal(sent[0][1].text, "@all Please confirm you have seen this.");
  assert.equal(sent[0][2].quoted, original);
});

test("tagall reconstructs a reply quote when the message store has no copy", async () => {
  const { ctx, sent } = createContext({
    message: {
      extendedTextMessage: {
        text: "!tagall",
        contextInfo: {
          stanzaId: "not-cached",
          participant: "2348012345678@s.whatsapp.net",
          quotedMessage: { conversation: "Please read the notice." }
        }
      }
    }
  });

  await tagAll.run(ctx);

  assert.equal(sent[0][1].text, "@all");
  assert.equal(sent[0][2].quoted.key.id, "not-cached");
  assert.equal(sent[0][2].quoted.key.participant, "2348012345678@s.whatsapp.net");
  assert.deepEqual(sent[0][2].quoted.message, { conversation: "Please read the notice." });
});

test("tagall refuses private chats without sending anything", async () => {
  const { ctx, sent, replies } = createContext({ jid: "2348012345678@s.whatsapp.net" });

  await tagAll.run(ctx);

  assert.equal(sent.length, 0);
  assert.equal(replies.length, 1);
  assert.match(replies[0], /inside a WhatsApp group/i);
});

test("tagall explains a WhatsApp mention rejection without pretending it succeeded", async () => {
  const error = new Error("not-authorized");
  error.output = { statusCode: 403 };
  const { ctx, sent, replies } = createContext({ sendError: error });

  await tagAll.run(ctx);

  assert.equal(sent.length, 0);
  assert.equal(replies.length, 1);
  assert.match(replies[0], /WhatsApp rejected the group mention message/i);
});

test("tagall lets unexpected send errors reach the central command error handler", async () => {
  const error = new Error("temporary socket failure");
  const { ctx } = createContext({ sendError: error });

  await assert.rejects(() => tagAll.run(ctx), /temporary socket failure/);
});

test("command loader resolves !all and !tag all to the native tagall command", async () => {
  const { lookup } = await loadCommands(path.resolve("commands"));
  for (const input of ["all", "tag all", "tagall", "everyone", "mentionall"]) {
    const parsed = resolveCommandInput(input, lookup);
    assert.ok(parsed, "command should resolve: " + input);
    assert.equal(parsed.definition.name, "tagall");
  }
});
