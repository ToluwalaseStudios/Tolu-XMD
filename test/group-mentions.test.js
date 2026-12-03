import test from "node:test";
import assert from "node:assert/strict";

import path from "node:path";
import groupCommands from "../commands/group.js";
import { loadCommands, resolveCommandInput } from "../handlers/command-loader.js";

const tagAll = groupCommands.find(command => command.name === "tagall");

function createContext({ jid = "120363000000000000@g.us", args = "", message, cachedQuote, sendError, groupSize = 10, participants = [], senderJid = "2348012345678@s.whatsapp.net", botJid = "2348000000000@s.whatsapp.net", metadataError } = {}) {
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

test("tagall sends one native @all mention and does not enumerate participants", async () => {
  const { ctx, sent } = createContext({ args: "Meeting starts at 5 PM. Please be on time." });

  await tagAll.run(ctx);

  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], ctx.jid);
  assert.deepEqual(sent[0][1], {
    text: "@all Meeting starts at 5 PM. Please be on time.",
    mentionAll: true
  });
  assert.deepEqual(sent[0][2], {});
  assert.equal("mentions" in sent[0][1], false);
});

test("tagall allows a regular member in groups with 32 or fewer participants", async () => {
  const { ctx, sent, replies } = createContext({ groupSize: 32 });
  await tagAll.run(ctx);
  assert.equal(sent.length, 1);
  assert.deepEqual(replies, []);
});

test("tagall allows a regular member to invoke it when the bot is an admin in a large group", async () => {
  const { ctx, sent, replies } = createContext({
    groupSize: 1500,
    participants: [
      { id: "2348012345678@s.whatsapp.net", admin: null },
      { id: "2348000000000@s.whatsapp.net", admin: "admin" }
    ]
  });
  await tagAll.run(ctx);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0][1], { text: "@all", mentionAll: true });
  assert.deepEqual(replies, []);
});

test("tagall blocks a large-group @all when the bot itself is not an admin", async () => {
  const { ctx, sent, replies } = createContext({
    groupSize: 1500,
    participants: [
      { id: "2348012345678@s.whatsapp.net", admin: null },
      { id: "2348099999999@s.whatsapp.net", admin: "admin" }
    ]
  });
  await tagAll.run(ctx);
  assert.equal(sent.length, 0);
  assert.equal(replies.length, 1);
  assert.match(replies[0], /Toluwalase XMD itself to be a group admin/i);
});

test("a regular member can still use native @all in a group of 32 even when the bot is not admin", async () => {
  const { ctx, sent, replies } = createContext({
    groupSize: 32,
    participants: [{ id: "2348012345678@s.whatsapp.net", admin: null }]
  });
  await tagAll.run(ctx);
  assert.equal(sent.length, 1);
  assert.deepEqual(replies, []);
});

test("tagall fails closed when group metadata cannot be verified", async () => {
  const { ctx, sent, replies } = createContext({ metadataError: new Error("offline") });
  await tagAll.run(ctx);
  assert.equal(sent.length, 0);
  assert.equal(replies.length, 1);
  assert.match(replies[0], /couldn't verify this group's settings/i);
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

test("tagall explains native WhatsApp permission rejection without fake fallback", async () => {
  const error = new Error("not-authorized");
  error.output = { statusCode: 403 };
  const { ctx, sent, replies } = createContext({ sendError: error });

  await tagAll.run(ctx);

  assert.equal(sent.length, 0);
  assert.equal(replies.length, 1);
  assert.match(replies[0], /groups with more than 32 members/i);
  assert.match(replies[0], /did not send a long list/i);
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
