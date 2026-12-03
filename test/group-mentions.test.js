import test from "node:test";
import assert from "node:assert/strict";

import groupCommands from "../commands/group.js";

const tagAll = groupCommands.find(command => command.name === "tagall");

function createContext({ jid = "120363000000000000@g.us", args = "", message, cachedQuote, sendError } = {}) {
  const sent = [];
  const replies = [];
  const ctx = {
    jid,
    args,
    msg: { key: { remoteJid: jid, id: "command-message" }, message: message || { conversation: "!tagall" } },
    config: { prefix: "!" },
    getMessageByKey: key => {
      assert.equal(key.remoteJid, jid);
      return cachedQuote || null;
    },
    sock: {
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

test("tagall works without sender-admin or bot-admin checks", async () => {
  let metadataCalls = 0;
  const { ctx, sent, replies } = createContext();
  ctx.sock.groupMetadata = async () => {
    metadataCalls += 1;
    return { participants: [] };
  };

  await tagAll.run(ctx);

  assert.equal(metadataCalls, 0);
  assert.equal(sent.length, 1);
  assert.deepEqual(replies, []);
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
