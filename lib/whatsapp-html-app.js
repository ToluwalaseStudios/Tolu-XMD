import { randomBytes, randomUUID } from "node:crypto";
import { generateWAMessageFromContent } from "@whiskeysockets/baileys";

export const HTML_APP_MAX_BYTES = 256 * 1024;
export const HTML_APP_PRIMITIVE = "GenAIaeacdsnwHtmlPrimitive";
const WHATSAPP_BOT_JID = "867051314767696@bot";

function encodeUnifiedResponse(value) {
  // WhatsApp's rich-response parser is more reliable with ASCII-escaped JSON.
  const json = JSON.stringify(value).replace(/[\u007f-\uffff]/g, char =>
    "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0")
  );
  return Buffer.from(json, "utf8").toString("base64");
}

export function buildHtmlAppContent(markup, {
  title = "Interactive game",
  height = 860,
  maxBytes = HTML_APP_MAX_BYTES,
  responseId = randomUUID()
} = {}) {
  if (typeof markup !== "string" || !markup.trim()) throw new TypeError("HTML game markup is empty.");
  if (!Number.isInteger(height) || height < 1 || height > 4096) throw new RangeError("HTML game height must be between 1 and 4096 pixels.");
  if (!Number.isInteger(maxBytes) || maxBytes < 1) throw new RangeError("HTML game byte limit is invalid.");
  if (Buffer.byteLength(markup, "utf8") > maxBytes) throw new RangeError("HTML game exceeds WhatsApp's inline app size limit.");
  if (typeof responseId !== "string" || !responseId.trim()) throw new TypeError("A rich-response ID is required.");

  const payload = `<style>html,body{margin:0;height:${height}px;max-height:${height}px;overflow:hidden}</style>${markup}`;
  const safeTitle = String(title).replace(/[\r\n]/g, " ").slice(0, 80);
  const sections = [{
    view_model: {
      primitive: {
        __typename: HTML_APP_PRIMITIVE,
        payload,
        trusted_sources: []
      },
      __typename: "GenAISingleLayoutViewModel"
    }
  }];

  return {
    messageContextInfo: {
      deviceListMetadata: {},
      deviceListMetadataVersion: 2,
      messageSecret: randomBytes(32),
      botMetadata: {
        messageDisclaimerText: safeTitle,
        botResponseId: responseId,
        richResponseSourcesMetadata: { sources: [] }
      }
    },
    botForwardedMessage: {
      message: {
        richResponseMessage: {
          messageType: 1,
          submessages: [{ messageType: 2, messageText: safeTitle }],
          unifiedResponse: {
            data: encodeUnifiedResponse({ response_id: responseId, sections })
          },
          contextInfo: {
            forwardingScore: 0,
            isForwarded: false,
            forwardedAiBotMessageInfo: { botJid: WHATSAPP_BOT_JID },
            forwardOrigin: 1
          }
        }
      }
    }
  };
}

export async function sendHtmlApp(sock, jid, markup, options = {}) {
  if (!sock || typeof sock.relayMessage !== "function") throw new TypeError("WhatsApp socket does not support inline app messages.");
  if (!jid) throw new TypeError("A destination chat is required.");
  const inner = buildHtmlAppContent(markup, options);
  const userJid = sock.user?.id || sock.authState?.creds?.me?.id || "";
  const message = generateWAMessageFromContent(jid, inner, { userJid });
  if (!message?.key?.id || !message.message) throw new Error("WhatsApp did not generate the inline game message.");

  await sock.relayMessage(jid, message.message, { messageId: message.key.id });

  if (options.bypassDownload === true) {
    try {
      const edit = generateWAMessageFromContent(jid, {
        botForwardedMessage: {
          message: {
            protocolMessage: {
              key: { remoteJid: jid, fromMe: true, id: message.key.id },
              type: 14,
              editedMessage: message.message
            }
          }
        }
      }, { userJid });
      if (edit?.key?.id && edit.message) {
        await sock.relayMessage(jid, edit.message, { messageId: edit.key.id });
      }
    } catch {
      // Initial delivery is retained if the optional render-refresh edit is rejected.
    }
  }
  return message.key;
}
