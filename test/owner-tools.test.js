import test from "node:test";
import assert from "node:assert/strict";
import { isOwnerPersonalDm } from "../commands/owner-tools.js";

const owner = "2348012345678@s.whatsapp.net";

test("allows the owner's own phone-number DM", () => {
  assert.equal(isOwnerPersonalDm({
    owner: true,
    jid: owner,
    senderJid: owner,
    msg: { key: { remoteJid: owner } },
    sock: { user: { id: owner } }
  }), true);
});

test("allows the owner's own LID DM when Baileys supplies the phone alternate", () => {
  assert.equal(isOwnerPersonalDm({
    owner: true,
    jid: "123456789012345@lid",
    senderJid: owner,
    msg: { key: {
      remoteJid: "123456789012345@lid",
      remoteJidAlt: owner
    } },
    sock: { user: { id: owner, lid: "123456789012345@lid" } }
  }), true);
});

test("allows the owner's LID self-chat when socket and chat use the same LID", () => {
  const lid = "123456789012345@lid";
  assert.equal(isOwnerPersonalDm({
    owner: true,
    jid: lid,
    senderJid: owner,
    msg: { key: { remoteJid: lid, fromMe: true } },
    sock: { user: { id: owner, lid } }
  }), true);
});

test("rejects another person's DM even when the owner sent the command", () => {
  assert.equal(isOwnerPersonalDm({
    owner: true,
    jid: "2348099999999@s.whatsapp.net",
    senderJid: owner,
    msg: { key: { remoteJid: "2348099999999@s.whatsapp.net", fromMe: true } },
    sock: { user: { id: owner } }
  }), false);
});

test("rejects group chats and non-owner senders", () => {
  assert.equal(isOwnerPersonalDm({
    owner: true,
    jid: "12345-678@g.us",
    senderJid: owner,
    msg: { key: { remoteJid: "12345-678@g.us" } },
    sock: { user: { id: owner } }
  }), false);
  assert.equal(isOwnerPersonalDm({
    owner: false,
    jid: owner,
    senderJid: "2348099999999@s.whatsapp.net",
    msg: { key: { remoteJid: owner } },
    sock: { user: { id: owner } }
  }), false);
});
