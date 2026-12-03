import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import groupCommands from "../commands/group.js";
import { loadCommands, resolveCommandInput } from "../handlers/command-loader.js";

const tagAll = groupCommands.find(command => command.name === "tagall");
const GROUP = "120363000000000000@g.us";
const SENDER = "2348012345678@s.whatsapp.net";
const OTHER = "2348098765432@s.whatsapp.net";
const BOT = "2348000000000@s.whatsapp.net";

function createContext({
  jid = GROUP,
  args = "",
  message,
  cachedQuote,
  participants = [
    { id: SENDER, admin: null },
    { id: OTHER, admin: null },
    { id: BOT, admin: null }
  ],
  senderJid = SENDER,
  botJid = BOT,
  metadataError
} = {}) {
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
        return { participants };
      },
      sendMessage: async (...values) => {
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

test("tagall sends a native compact @all mention without listing member JIDs", async () => {
  const { ctx, sent, replies } = createContext({ args: "Meeting starts at 5 PM." });
  await tagAll.run(ctx);

  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], GROUP);
  assert.deepEqual(sent[0][1], {
    text: "@all Meeting starts at 5 PM.",
    mentionAll: true
  });
  assert.deepEqual(sent[0][2], {});
  assert.equal(sent[0][1].mentionAll, true);
  assert.equal("mentions" in sent[0][1], false);
  assert.deepEqual(replies, []);
});

test("tagall does not require participant JIDs or bot admin status", async () => {
  const { ctx, sent, replies } = createContext({ participants: [] });
  await tagAll.run(ctx);

  assert.equal(sent.length, 1);
  assert.equal(sent[0][1].text, "@all");
  assert.equal(sent[0][1].mentionAll, true);
  assert.equal("mentions" in sent[0][1], false);
  assert.deepEqual(replies, []);
});

test("tagall replying to a message keeps the compact mention payload and quote", async () => {
  const original = {
    key: {
      remoteJid: GROUP,
      id: "original-message",
      participant: SENDER,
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
          participant: SENDER,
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
  assert.equal("mentions" in sent[0][1], false);
  assert.equal(sent[0][2].quoted, original);
});

test("tagall fails closed when group metadata cannot be loaded", async () => {
  const { ctx, sent, replies } = createContext({ metadataError: new Error("offline") });
  await tagAll.run(ctx);
  assert.equal(sent.length, 0);
  assert.equal(replies.length, 1);
  assert.match(replies[0], /couldn't load this group's members/i);
});

test("tagall refuses private chats without sending anything", async () => {
  const { ctx, sent, replies } = createContext({ jid: SENDER });
  await tagAll.run(ctx);
  assert.equal(sent.length, 0);
  assert.equal(replies.length, 1);
  assert.match(replies[0], /inside a WhatsApp group/i);
});

test("tagall does not depend on enumerating individual member JIDs", async () => {
  const { ctx, sent, replies } = createContext({ participants: [] });
  await tagAll.run(ctx);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][1].mentionAll, true);
  assert.deepEqual(replies, []);
});

test("command loader resolves !all and !tag all to tagall", async () => {
  const { lookup } = await loadCommands(path.resolve("commands"));
  for (const input of ["all", "tag all", "tagall", "everyone", "mentionall"]) {
    const parsed = resolveCommandInput(input, lookup);
    assert.ok(parsed, "command should resolve: " + input);
    assert.equal(parsed.definition.name, "tagall");
  }
});
