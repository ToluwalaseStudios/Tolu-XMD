import { downloadMediaMessage } from "@whiskeysockets/baileys";

const CATEGORY = "Disappearing";
const MAX_DURATION_SECONDS = 365 * 24 * 60 * 60;
const DURATION_UNIT_SECONDS = Object.freeze({
  s: 1, sec: 1, secs: 1, second: 1, seconds: 1,
  m: 60, min: 60, mins: 60, minute: 60, minutes: 60,
  h: 3600, hr: 3600, hrs: 3600, hour: 3600, hours: 3600,
  d: 86400, day: 86400, days: 86400
});
const DURATION_PART = "(?:\\d+\\s*(?:seconds|second|secs|sec|s|minutes|minute|mins|min|m|hours|hour|hrs|hr|h|days|day|d)\\s*)+";
const TARGET_PART = "(?:\\+?\\d{8,15}|\\d+(?:-\\d+)*@g\\.us)";

function parseDuration(value) {
  const compact = String(value || "").toLowerCase().replace(/\s+/g, "");
  if (!compact) return null;

  const pattern = /(\d+)(seconds|second|secs|sec|s|minutes|minute|mins|min|m|hours|hour|hrs|hr|h|days|day|d)/g;
  let total = 0;
  let consumed = 0;
  const seenUnits = new Set();

  for (const match of compact.matchAll(pattern)) {
    if (match.index !== consumed) return null;
    const amount = Number(match[1]);
    const unit = match[2];
    if (!Number.isSafeInteger(amount) || amount < 1 || seenUnits.has(unit)) return null;
    seenUnits.add(unit);
    total += amount * DURATION_UNIT_SECONDS[unit];
    if (!Number.isSafeInteger(total) || total > MAX_DURATION_SECONDS) return null;
    consumed += match[0].length;
  }

  return consumed === compact.length && total >= 1 ? total : null;
}

function formatDuration(seconds) {
  let remaining = seconds;
  const parts = [];
  for (const [unitSeconds, label] of [[86400, "day"], [3600, "hour"], [60, "minute"], [1, "second"]]) {
    const amount = Math.floor(remaining / unitSeconds);
    if (!amount) continue;
    parts.push(amount + " " + label + (amount === 1 ? "" : "s"));
    remaining %= unitSeconds;
  }
  return parts.join(" ");
}

function parseTarget(value) {
  const raw = String(value || "").trim();
  if (/^\+?\d{8,15}$/.test(raw)) {
    const number = raw.replace(/\D/g, "");
    return { jid: number + "@s.whatsapp.net", isGroup: false, label: "+" + number };
  }
  if (/^\d+(?:-\d+)*@g\.us$/i.test(raw)) {
    return { jid: raw.toLowerCase(), isGroup: true, label: "group " + raw.toLowerCase() };
  }
  return null;
}

function isOwnerDm(ctx) {
  return Boolean(ctx.owner) && !String(ctx.jid || "").endsWith("@g.us") &&
    (String(ctx.jid || "").endsWith("@s.whatsapp.net") ||
     String(ctx.jid || "").endsWith("@lid") ||
     String(ctx.jid || "").endsWith("@hosted.lid"));
}

function normalizeJid(value) {
  return String(value || "").trim().toLowerCase().replace(/:\d+@/, "@");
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

function botIsGroupAdmin(metadata, sock) {
  const self = new Set([
    normalizeJid(sock.user?.id),
    normalizeJid(sock.user?.lid)
  ].filter(Boolean));
  return (metadata.participants || []).some(participant => {
    const ids = [participant.id, participant.jid, participant.lid, participant.phoneNumber, participant.pn]
      .map(normalizeJid).filter(Boolean);
    return ids.some(id => self.has(id)) &&
      (participant.admin === "admin" || participant.admin === "superadmin" || participant.isAdmin);
  });
}

function durationHelp(prefix) {
  return [
    "Custom durations: 5s, 30s, 2m, 15m, 1h, 1d or combined values such as 1h30m.",
    "Use s (seconds), m (minutes), h (hours), d (days); maximum 365 days.",
    "",
    prefix + "disappear <number|group-JID> <duration> <message>",
    prefix + "disappear 2348012345678 5s Temporary message",
    prefix + "disappear 120363000000000000@g.us 1m Group message",
    "",
    prefix + "disappearchat <number|group-JID> <duration|off>",
    prefix + "disappearmedia <number|group-JID> <duration> [caption]"
  ].join("\n");
}

export function createDisappearingCommands({ downloadMedia = downloadMediaMessage } = {}) {
const commands = [
  {
    name: "disappear",
    aliases: ["disappeartext", "dtext", "dms", "fade"],
    category: CATEGORY,
    description: "Send one text message with a custom disappearing timer.",
    run: async ctx => {
      if (!isOwnerDm(ctx)) {
        await ctx.reply("🔒 Owner-only. Run this command in your private DM with the bot.");
        return;
      }
      const match = String(ctx.args || "").trim().match(new RegExp("^(" + TARGET_PART + ")\\s+(" + DURATION_PART + ")\\s+([\\s\\S]+)$", "i"));
      const target = match ? parseTarget(match[1]) : null;
      const seconds = match ? parseDuration(match[2]) : null;
      if (!match || !target || !seconds || !match[3].trim()) {
        await ctx.reply(durationHelp(ctx.config.prefix));
        return;
      }
      try {
        await ctx.sock.sendMessage(target.jid, { text: match[3].trim() }, { ephemeralExpiration: seconds });
        await ctx.reply("✅ Sent to " + target.label + " with a custom " + formatDuration(seconds) +
          " disappearing timer. The command stayed in this private control chat.");
      } catch (error) {
        ctx.logger?.warn?.({ err: error, target: target.jid, seconds }, "Disappearing text send failed");
        await ctx.reply("❌ WhatsApp rejected the disappearing message. No success was reported.");
      }
    }
  },
  {
    name: "disappearchat",
    aliases: ["chatdisappear", "disappearall"],
    category: CATEGORY,
    description: "Set or turn off a custom disappearing-message timer for a whole chat or group.",
    run: async ctx => {
      if (!isOwnerDm(ctx)) {
        await ctx.reply("🔒 Owner-only. Run this command in your private DM with the bot.");
        return;
      }
      const match = String(ctx.args || "").trim().match(new RegExp("^(" + TARGET_PART + ")\\s+(off|" + DURATION_PART + ")$", "i"));
      const target = match ? parseTarget(match[1]) : null;
      if (!match || !target) {
        await ctx.reply("Usage: " + ctx.config.prefix + "disappearchat <number|group-JID> <duration|off>\n" + durationHelp(ctx.config.prefix));
        return;
      }
      const seconds = /^off$/i.test(match[2]) ? false : parseDuration(match[2]);
      if (seconds === null) {
        await ctx.reply("❌ Invalid duration. " + durationHelp(ctx.config.prefix));
        return;
      }
      try {
        if (target.isGroup) {
          const metadata = await ctx.sock.groupMetadata(target.jid);
          if (!botIsGroupAdmin(metadata, ctx.sock)) {
            await ctx.reply("❌ I could not change that group's timer because Toluwalase XMD is not a group admin. Make the bot an admin in that group, then try again. No change was made.");
            return;
          }
        }
        await ctx.sock.sendMessage(target.jid, { disappearingMessagesInChat: seconds });
        await ctx.reply("✅ Chat timer update sent for " + target.label + ": " +
          (seconds === false ? "OFF" : formatDuration(seconds)) + ".");
      } catch (error) {
        ctx.logger?.warn?.({ err: error, target: target.jid, seconds }, "Chat disappearing timer update failed");
        await ctx.reply("❌ WhatsApp rejected the chat timer change. For groups, confirm the bot is an admin and group settings allow admins to change it. No success was reported.");
      }
    }
  },
  {
    name: "disappearmedia",
    aliases: ["fade-media", "dmedia"],
    category: CATEGORY,
    description: "Send replied-to photo, video, audio, document or sticker with a custom disappearing timer.",
    run: async ctx => {
      if (!isOwnerDm(ctx)) {
        await ctx.reply("🔒 Owner-only. Run this command in your private DM with the bot.");
        return;
      }
      const match = String(ctx.args || "").trim().match(new RegExp("^(" + TARGET_PART + ")\\s+(" + DURATION_PART + ")(?:\\s+([\\s\\S]*))?$", "i"));
      const target = match ? parseTarget(match[1]) : null;
      const seconds = match ? parseDuration(match[2]) : null;
      if (!match || !target || !seconds) {
        await ctx.reply("Reply to media in this private bot chat, then use:\n" +
          ctx.config.prefix + "disappearmedia <number|group-JID> <duration> [caption]\n" +
          durationHelp(ctx.config.prefix));
        return;
      }

      const commandContent = unwrapMessageContent(ctx.msg);
      const contextInfo = commandContent?.extendedTextMessage?.contextInfo ||
        commandContent?.imageMessage?.contextInfo ||
        commandContent?.videoMessage?.contextInfo;
      const stanzaId = contextInfo?.stanzaId;
      const quotedKey = {
        remoteJid: contextInfo?.remoteJid || ctx.jid,
        id: stanzaId,
        ...(contextInfo?.participant ? { participant: contextInfo.participant } : {})
      };
      const storedMessage = stanzaId ? ctx.getMessageByKey?.(quotedKey) : null;
      const quoted = storedMessage || (contextInfo?.quotedMessage ? {
        key: quotedKey,
        message: contextInfo.quotedMessage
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
        await ctx.reply("✅ Media sent to " + target.label + " with a custom " + formatDuration(seconds) +
          " disappearing timer. The command and control-chat original were not forwarded.");
      } catch (error) {
        ctx.logger?.warn?.({ err: error, target: target.jid, seconds }, "Disappearing media send failed");
        await ctx.reply("❌ The media could not be downloaded or WhatsApp rejected the send. No success was reported.");
      }
    }
  }
];

return commands;
}

export default createDisappearingCommands();
