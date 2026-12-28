import { downloadMediaMessage } from "@whiskeysockets/baileys";

const CATEGORY = "Disappearing";
const TIMER_SECONDS = Object.freeze({
  "24h": 86400, "24hour": 86400, "24hours": 86400,
  "1d": 86400, "1day": 86400, "1days": 86400,
  "7d": 604800, "7day": 604800, "7days": 604800,
  "90d": 7776000, "90day": 7776000, "90days": 7776000
});
const DURATION_PART = "(?:24\\s*(?:h|hours?)|1\\s*(?:d|days?)|7\\s*(?:d|days?)|90\\s*(?:d|days?))";
const TARGET_PART = "(?:\\+?\\d{8,15}|\\d+(?:-\\d+)*@g\\.us)";

function parseDuration(value) {
  const compact = String(value || "").toLowerCase().replace(/[\\s_-]+/g, "");
  return TIMER_SECONDS[compact] || null;
}

function formatDuration(seconds) {
  if (seconds === 86400) return "24 hours (1 day)";
  if (seconds === 604800) return "7 days";
  if (seconds === 7776000) return "90 days";
  return String(seconds) + " seconds";
}

function durationHelp(prefix) {
  return [
    "WhatsApp's documented disappearing-message timers are 24h (or 1d), 7d and 90d.",
    "Custom seconds/minutes such as 1s, 2s, 5s or 50m are not supported by the standard WhatsApp timer.",
    "",
    prefix + "disappear <number|group-JID> <24h|1d|7d|90d> <message>",
    prefix + "disappear 2348012345678 24h Temporary message",
    "",
    prefix + "disappearchat <number|group-JID> <24h|1d|7d|90d|off>",
    prefix + "disappearchat 120363000000000000@g.us 7d",
    "",
    prefix + "disappearmedia <number|group-JID> <24h|1d|7d|90d> [caption]"
  ].join("\\n");
}

function parseTarget(value) {
  const raw = String(value || "").trim();
  if (/^\\+?\\d{8,15}$/.test(raw)) {
    const number = raw.replace(/\\D/g, "");
    return { jid: number + "@s.whatsapp.net", label: "+" + number };
  }
  if (/^\\d+(?:-\\d+)*@g\\.us$/i.test(raw)) {
    return { jid: raw.toLowerCase(), label: "group " + raw.toLowerCase() };
  }
  return null;
}

function isOwnerDm(ctx) {
  return Boolean(ctx.owner) && !String(ctx.jid || "").endsWith("@g.us") &&
    (String(ctx.jid || "").endsWith("@s.whatsapp.net") ||
     String(ctx.jid || "").endsWith("@lid") ||
     String(ctx.jid || "").endsWith("@hosted.lid"));
}

function unwrapMessageContent(message) {
  let current = message?.message || message;
  for (let depth = 0; current && depth < 8; depth += 1) {
    const next = current.ephemeralMessage?.message ||
      current.viewOnceMessage?.message ||
      current.viewOnceMessageV2?.message ||
      current.viewOnceMessageV2Extension?.message ||
      current.documentWithCaptionMessage?.message;
    if (!next) break;
    current = next;
  }
  return current;
}

function mediaKind(message) {
  const content = unwrapMessageContent(message);
  for (const kind of ["imageMessage", "videoMessage", "audioMessage", "documentMessage", "stickerMessage"]) {
    if (content?.[kind]) return [kind, content[kind]];
  }
  return null;
}

export function createDisappearingCommands({
  downloadMedia = downloadMediaMessage
} = {}) {
  return [
    {
      name: "disappear",
      aliases: ["disappeartext", "dtext", "dms", "fade"],
      category: CATEGORY,
      description: "Send one message with WhatsApp's native disappearing-message expiry.",
      run: async ctx => {
        if (!isOwnerDm(ctx)) {
          await ctx.reply("🔒 Owner-only. Run this command in your private DM with the bot.");
          return;
        }
        const match = String(ctx.args || "").trim().match(
          new RegExp("^(" + TARGET_PART + ")\\s+(" + DURATION_PART + ")\\s+([\\s\\S]+)$", "i")
        );
        const target = match ? parseTarget(match[1]) : null;
        const seconds = match ? parseDuration(match[2]) : null;
        if (!match || !target || !seconds || !match[3].trim()) {
          await ctx.reply(durationHelp(ctx.config.prefix));
          return;
        }
        try {
          await ctx.sock.sendMessage(target.jid, { text: match[3].trim() }, {
            ephemeralExpiration: seconds
          });
          await ctx.reply("✅ Message sent to " + target.label + " with WhatsApp's " +
            formatDuration(seconds) + " disappearing-message expiry. The control command stayed in your private bot chat.");
        } catch (error) {
          ctx.logger?.warn?.({ err: error, target: target.jid, seconds }, "Disappearing text send failed");
          await ctx.reply("❌ WhatsApp did not accept the disappearing message. No success was reported.");
        }
      }
    },
    {
      name: "disappearchat",
      aliases: ["chatdisappear", "disappearall"],
      category: CATEGORY,
      description: "Set WhatsApp's native disappearing-message timer for one chat.",
      run: async ctx => {
        if (!isOwnerDm(ctx)) {
          await ctx.reply("🔒 Owner-only. Run this command in your private DM with the bot.");
          return;
        }
        const match = String(ctx.args || "").trim().match(
          new RegExp("^(" + TARGET_PART + ")\\s+(off|" + DURATION_PART + ")$", "i")
        );
        const target = match ? parseTarget(match[1]) : null;
        if (!match || !target) {
          await ctx.reply("Usage: " + ctx.config.prefix +
            "disappearchat <number|group-JID> <24h|1d|7d|90d|off>\\n" + durationHelp(ctx.config.prefix));
          return;
        }

        const seconds = /^off$/i.test(match[2]) ? 0 : parseDuration(match[2]);
        if (seconds === null) {
          await ctx.reply("❌ Unsupported WhatsApp timer. Choose 24h (1d), 7d, 90d or off.\\n" +
            durationHelp(ctx.config.prefix));
          return;
        }

        try {
          await ctx.sock.sendMessage(target.jid, {
            disappearingMessagesInChat: seconds === 0 ? false : seconds
          });
          const result = seconds === 0 ? "OFF" : formatDuration(seconds);
          await ctx.reply("✅ WhatsApp's native chat timer was set to " + result + " for " +
            target.label + ". It applies to new messages from everyone in that chat, not only the bot. " +
            "WhatsApp may show a timer-change system notice in the target chat. Your control command was not forwarded.");
        } catch (error) {
          ctx.logger?.warn?.({ err: error, target: target.jid, seconds }, "Native chat disappearing timer update failed");
          await ctx.reply("❌ WhatsApp rejected the chat-timer change. Check whether the bot is allowed to change that chat's settings.");
        }
      }
    },
    {
      name: "disappearmedia",
      aliases: ["fade-media", "dmedia"],
      category: CATEGORY,
      description: "Send replied-to media with WhatsApp's native disappearing-message expiry.",
      run: async ctx => {
        if (!isOwnerDm(ctx)) {
          await ctx.reply("🔒 Owner-only. Run this command in your private DM with the bot.");
          return;
        }
        const match = String(ctx.args || "").trim().match(
          new RegExp("^(" + TARGET_PART + ")\\s+(" + DURATION_PART + ")(?:\\s+([\\s\\S]*))?$", "i")
        );
        const target = match ? parseTarget(match[1]) : null;
        const seconds = match ? parseDuration(match[2]) : null;
        if (!match || !target || !seconds) {
          await ctx.reply("Reply to media in this private bot chat, then use:\\n" +
            ctx.config.prefix + "disappearmedia <number|group-JID> <24h|1d|7d|90d> [caption]\\n" +
            durationHelp(ctx.config.prefix));
          return;
        }

        const commandContent = unwrapMessageContent(ctx.msg);
        const quotedInfo = commandContent?.extendedTextMessage?.contextInfo ||
          commandContent?.imageMessage?.contextInfo ||
          commandContent?.videoMessage?.contextInfo;
        const stanzaId = quotedInfo?.stanzaId;
        const quotedKey = {
          remoteJid: quotedInfo?.remoteJid || ctx.jid,
          id: stanzaId,
          ...(quotedInfo?.participant ? { participant: quotedInfo.participant } : {})
        };
        const storedMessage = stanzaId ? ctx.getMessageByKey?.(quotedKey) : null;
        const quoted = storedMessage || (quotedInfo?.quotedMessage ? {
          key: quotedKey,
          message: quotedInfo.quotedMessage
        } : null);
        const found = mediaKind(quoted);
        if (!quoted || !found) {
          await ctx.reply("❌ Reply to a photo, video, audio, document or sticker in this DM. The original media must still be available to the bot.");
          return;
        }

        const [kind, metadata] = found;
        try {
          const buffer = await downloadMedia(quoted, "buffer", {}, {
            logger: ctx.logger,
            ...(typeof ctx.sock.updateMediaMessage === "function"
              ? { reuploadRequest: ctx.sock.updateMediaMessage.bind(ctx.sock) }
              : {})
          });
          if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error("Media download returned no data.");
          const caption = String(match[3] || "").trim();
          let payload;
          if (kind === "imageMessage") payload = { image: buffer, mimetype: metadata.mimetype, ...(caption ? { caption } : {}) };
          else if (kind === "videoMessage") payload = { video: buffer, mimetype: metadata.mimetype, ...(caption ? { caption } : {}) };
          else if (kind === "audioMessage") payload = { audio: buffer, mimetype: metadata.mimetype, ptt: Boolean(metadata.ptt) };
          else if (kind === "documentMessage") payload = { document: buffer, mimetype: metadata.mimetype, fileName: metadata.fileName || "document", ...(caption ? { caption } : {}) };
          else payload = { sticker: buffer };

          await ctx.sock.sendMessage(target.jid, payload, { ephemeralExpiration: seconds });
          await ctx.reply("✅ Media sent to " + target.label + " with WhatsApp's " +
            formatDuration(seconds) + " disappearing-message expiry. The control command and original media were not forwarded.");
        } catch (error) {
          ctx.logger?.warn?.({ err: error, target: target.jid, seconds }, "Disappearing media send failed");
          await ctx.reply("❌ The media could not be downloaded or WhatsApp rejected the disappearing send. No success was reported.");
        }
      }
    }
  ];
}

export default createDisappearingCommands();
