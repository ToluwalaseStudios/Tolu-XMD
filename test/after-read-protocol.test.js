import test from "node:test";
import assert from "node:assert/strict";
import { proto } from "@whiskeysockets/baileys";

test("Baileys protobuf round-trips WhatsApp's standard ContextInfo expiration field", () => {
  const message = proto.Message.fromObject({
    extendedTextMessage: {
      text: "temporary test",
      contextInfo: { expiration: 86400 }
    }
  });
  const encoded = proto.Message.encode(message).finish();
  const decoded = proto.Message.decode(encoded);
  assert.equal(Number(decoded.extendedTextMessage?.contextInfo?.expiration), 86400);
});
