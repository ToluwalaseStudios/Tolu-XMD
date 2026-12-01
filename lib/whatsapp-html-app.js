import { randomBytes, randomUUID } from "node:crypto";
import { generateWAMessageFromContent } from "@whiskeysockets/baileys";

export const HTML_APP_MAX_BYTES = 256 * 1024;
export const HTML_APP_PRIMITIVE = "GenAIaeacdsnwHtmlPrimitive";

export function buildHtmlAppContent(markup, { title = "", height = 860, maxBytes = HTML_APP_MAX_BYTES } = {}) {
  if (typeof markup !== "string" || !markup.trim()) throw new TypeError("HTML game markup is empty.");
  if (!Number.isInteger(height) || height < 1 || height > 4096) throw new RangeError("HTML game height must be between 1 and 4096 pixels.");
  if (!Number.isInteger(maxBytes) || maxBytes < 1) throw new RangeError("HTML game byte limit is invalid.");
  if (Buffer.byteLength(markup, "utf8") > maxBytes) throw new RangeError("HTML game exceeds WhatsApp's inline app size limit.");

  const payload = `<style>html,body{margin:0;height:${height}px;max-height:${height}px;overflow:hidden}</style>${markup}`;
  const sections = [{
    view_model: {
      primitive: {
        payload,
        trusted_sources: [],
        __typename: HTML_APP_PRIMITIVE
      },
      __typename: "GenAISingleLayoutViewModel"
    }
  }];

  return {
    messageContextInfo: {
      deviceListMetadata: {},
      deviceListMetadataVersion: 2,
      botMetadata: {
        messageDisclaimerText: String(title).slice(0, 80),
        richResponseSourcesMetadata: { sources: [] },
        messageSecret: randomBytes(32)
      }
    },
    botForwardedMessage: {
      message: {
        richResponseMessage: {
          messageType: 1,
          submessages: [],
          unifiedResponse: {
            data: Buffer.from(JSON.stringify({ response_id: randomUUID(), sections })).toString("base64")
          },
          contextInfo: {
            forwardingScore: 1,
            isForwarded: true,
            forwardedAiBotMessageInfo: { botJid: "0@bot" },
            forwardOrigin: 4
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

  // WhatsApp's HTML-card renderer sometimes hides the first delivery behind a download prompt.
  // An identical edit is the documented workaround; games use touch controls, so no keyboard is needed.
  if (options.bypassDownload !== false) {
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
      // The original game card has already been delivered; keep it usable if the edit is unsupported.
    }
  }
  return message.key;
}
