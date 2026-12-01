import test from "node:test";
import assert from "node:assert/strict";
import { buildHtmlAppContent, HTML_APP_MAX_BYTES, HTML_APP_PRIMITIVE, sendHtmlApp } from "../lib/whatsapp-html-app.js";

function decodedSections(message) {
  const encoded = message.botForwardedMessage.message.richResponseMessage.unifiedResponse.data;
  return JSON.parse(Buffer.from(encoded, "base64").toString("utf8")).sections;
}

test("HTML app builder creates WhatsApp's inline HTML primitive", () => {
  const message = buildHtmlAppContent("<canvas id='game'></canvas>", { title: "Arcade", height: 850 });
  assert.equal(message.messageContextInfo.botMetadata.messageDisclaimerText, "Arcade");
  assert.equal(message.messageContextInfo.messageSecret.length, 32);
  const [section] = decodedSections(message);
  assert.equal(section.view_model.primitive.__typename, HTML_APP_PRIMITIVE);
  assert.match(section.view_model.primitive.payload, /height:850px/);
  assert.match(section.view_model.primitive.payload, /<canvas id='game'/);
  assert.deepEqual(section.view_model.primitive.trusted_sources, []);
});

test("HTML app rejects empty, oversized and invalid-height markup", () => {
  assert.throws(() => buildHtmlAppContent("  "), /empty/);
  assert.throws(() => buildHtmlAppContent("x".repeat(HTML_APP_MAX_BYTES + 1)), /size limit/);
  assert.throws(() => buildHtmlAppContent("<p>x</p>", { height: 4097 }), /height/);
});

test("sendHtmlApp relays an in-chat app and its optional render edit", async () => {
  const calls = [];
  const sock = {
    user: { id: "100@s.whatsapp.net" },
    relayMessage: async (jid, message, options) => {
      calls.push({ jid, message, options });
      return "ok";
    }
  };
  const key = await sendHtmlApp(sock, "200@s.whatsapp.net", "<canvas></canvas>", {
    title: "Arcade", height: 850, bypassDownload: true
  });
  assert.ok(key.id);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].jid, "200@s.whatsapp.net");
  assert.ok(calls[0].message.botForwardedMessage.message.richResponseMessage);
  assert.equal(calls[0].options.messageId, key.id);
  assert.equal(calls[1].message.botForwardedMessage.message.protocolMessage.type, 14);
});
