import { downloadMediaMessage } from "@whiskeysockets/baileys";

const CATEGORY = "Disappearing";
const DURATIONS = Object.freeze({
  "24h": 86400,
  "1d": 86400,
  "7d": 604800,
  "90d": 7776000
});

function parseDuration(value) {
  return DURATIONS[String(value || "").trim().toLowerCase()] ?? null;
}

function formatDuration(seconds) {
  return seconds === 86400 ? "24 hours" :
    seconds === 604800 ? "7 days" :
    seconds === 7776000 ? "90 days" : "unknown duration";
}

function isOwnerDm(ctx) {
  return Boolean(ctx.owner) && !String(ctx.jid || "").endsWith("@g.us") &&
    (String(ctx.jid || "").endsWith("@s.whatsapp.net") ||
     String(ctx.jid || "").endsWith("@lid"));
}

function normalizeJid(value) {
  return String(value || "").trim().toLowerCase().replace(/^\d+:\d+@/, "");
}

function mediaKind(message) {
  for (const kind of ["imageMessage", "videoMessage", "audioMessage", "documentMessage", "stickerMessage"]) {
    if (message?.[kind]) return [kind, message[kind]];
  }
  return null;
}

function botIsGroupAdmin(metadata, sock) {
  const self = new Set([
    normalizeJid(sock.user?.id),
    normalizeJid(sock.user?.lid)
  ].filter(Boolean));
  return (metadata.participants || []).some(participant => {
    const ids = [participant.id, participant.jid, participant.lid, participant.phoneNumber]
      .map(normalizeJid).filter(Boolean);
    return ids.some(id => self.has(id)) &&
      (participant.admin === "admin" || participant.admin === "superadmin" || participant.isAdmin);
  });
}

function durationHelp(prefix) {
  return "Supported WhatsApp timers are 24h, 7d and 90d. Custom seconds/minutes are not supported reliably by WhatsApp.\n" +
    "Use: " + prefix + "disappear <phone-number> <24h|7d|90d> <message>";
}

const commands = [
  {
    name: "disappear",
    aliases: ["disappeartext", "dtext", "dms", "fade"],
    category: CATEGORY,
    description: "Send one text message using a WhatsApp-supported disappearing timer.",
    run: async ctx => {
      if (!isOwnerDm(ctx)) {
        await ctx.reply("🔒 Owner-only. Run this command in your private DM with the bot.");
        return;
      }
      const input = String(ctx.args || "").trim();
      const match = input.match(/^(\+?\d{8,15})\s+(24h|1d|7d|90d)\s+([\s\S]+)$/i);
      if (!match || !match[3].trim()) {
        await ctx.reply(durationHelp(ctx.config.prefix) +
          "\nExamples:\n" + ctx.config.prefix + "disappear 2348012345678 24h Temporary message\n" +
          ctx.config.prefix + "disappear 2348012345678 7d Another message");
        return;
      }
      const number = match[1].replace(/\D/g, "");
      const seconds = parseDuration(match[2]);
      const target = number + "@s.whatsapp.net";
      try {
        await ctx.sock.sendMessage(target, { text: match[3].trim() }, { ephemeralExpiration: seconds });
        await ctx.reply("✅ Sent to +" + number + " using WhatsApp's " + formatDuration(seconds) +
          " disappearing-message timer. The command stayed in this private control chat.");
      } catch (error) {
        ctx.logger?.warn?.({ err: error, target }, "Disappearing text send failed");
        await ctx.reply("❌ WhatsApp rejected the disappearing message. No success was reported.");
      }
    }
  },
  {
    name: "disappearchat",
    aliases: ["chatdisappear", "disappearall"],
    category: CATEGORY,
    description: "Set or turn off the native disappearing-message timer for a whole chat or group.",
    run: async ctx => {
      if (!isOwnerDm(ctx)) {
        await ctx.reply("🔒 Owner-only. Run this command in your private DM with the bot.");
        return;
      }
      const match = String(ctx.args || "").trim().match(/^((?:\+?\d{8,15})|(?:[\d-]+@g\.us))\s+(off|24h|1d|7d|90d)$/i);
      if (!match) {
        await ctx.reply("Usage: " + ctx.config.prefix + "disappearchat <phone-number|group-JID> <24h|7d|90d|off>\n" +
          "For groups, the bot must be a group admin. Find the JID privately with " + ctx.config.prefix + "groupjid.\n" +
          "WhatsApp-supported timers: 24h, 7d, 90d.");
        return;
      }
      const destination = match[1].toLowerCase();
      const isGroup = destination.endsWith("@g.us");
      const number = destination.replace(/\D/g, "");
      const target = isGroup ? destination : number + "@s.whatsapp.net";
      const seconds = /^off$/i.test(match[2]) ? false : parseDuration(match[2]);
      try {
        if (isGroup) {
          const metadata = await ctx.sock.groupMetadata(target);
          if (!botIsGroupAdmin(metadata, ctx.sock)) {
            await ctx.reply("❌ I could not change that group's timer because Toluwalase XMD is not a group admin. Make the bot an admin in that group, then try again. No change was made.");
            return;
          }
        }
        await ctx.sock.sendMessage(target, { disappearingMessagesInChat: seconds });
        await ctx.reply("✅ WhatsApp accepted the disappearing-message setting for " +
          (isGroup ? "group " + target : "+" + number) + ": " +
          (seconds === false ? "OFF" : formatDuration(seconds)) + ".");
      } catch (error) {
        ctx.logger?.warn?.({ err: error, target }, "Chat disappearing timer update failed");
        await ctx.reply("❌ WhatsApp rejected the chat timer change. For groups, confirm the bot is an admin and that group settings allow admins to change this option. No success was reported.");
      }
    }
  },
  {
    name: "disappearmedia",
    aliases: ["fade-media", "dmedia"],
    category: CATEGORY,
    description: "Send replied-to photo, video, audio, document or sticker using a WhatsApp-supported disappearing timer.",
    run: async ctx => {
      if (!isOwnerDm(ctx)) {
        await ctx.reply("🔒 Owner-only. Run this command in your private DM with the bot.");
        return;
      }
      const match = String(ctx.args || "").trim().match(/^(\+?\d{8,15})\s+(24h|1d|7d|90d)(?:\s+([\s\S]*))?$/i);
      if (!match) {
        await ctx.reply("Reply to media in this private bot chat, then use:\n" +
          ctx.config.prefix + "disappearmedia <phone-number> <24h|7d|90d> [caption]\n" +
          "WhatsApp-supported timers: 24h, 7d, 90d.");
        return;
      }
      const seconds = parseDuration(match[2]);
      const contextInfo = ctx.msg?.message?.extendedTextMessage?.contextInfo ||
        ctx.msg?.message?.imageMessage?.contextInfo ||
        ctx.msg?.message?.videoMessage?.contextInfo;
      const stanzaId = contextInfo?.stanzaId;
      const quoted = stanzaId ? ctx.getMessageByKey?.({
        remoteJid: ctx.jid, id: stanzaId, participant: contextInfo.participant
      }) : null;
      const found = mediaKind(quoted?.message || contextInfo?.quotedMessage);
      if (!found) {
        await ctx.reply("❌ Reply to a photo, video, audio, document or sticker in this DM. The original media must still be available to the bot.");
        return;
      }
      const number = match[1].replace(/\D/g, "");
      const target = number + "@s.whatsapp.net";
      const [kind, metadata] = found;
      try {
        const buffer = await downloadMediaMessage(quoted, "buffer", {}, {
          logger: ctx.logger, reuploadRequest: ctx.sock.updateMediaMessage
        });
        if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error("Media download returned no data.");
        const caption = String(match[3] || "").trim();
        let payload;
        if (kind === "imageMessage") payload = { image: buffer, mimetype: metadata.mimetype, ...(caption ? { caption } : {}) };
        else if (kind === "videoMessage") payload = { video: buffer, mimetype: metadata.mimetype, ...(caption ? { caption } : {}) };
        else if (kind === "audioMessage") payload = { audio: buffer, mimetype: metadata.mimetype, ptt: Boolean(metadata.ptt) };
        else if (kind === "documentMessage") payload = { document: buffer, mimetype: metadata.mimetype, fileName: metadata.fileName || "document", ...(caption ? { caption } : {}) };
        else payload = { sticker: buffer };
        await ctx.sock.sendMessage(target, payload, { ephemeralExpiration: seconds });
        await ctx.reply("✅ Media sent to +" + number + " using WhatsApp's " + formatDuration(seconds) +
          " disappearing-message timer. The command and control-chat original were not forwarded.");
      } catch (error) {
        ctx.logger?.warn?.({ err: error, target }, "Disappearing media send failed");
        await ctx.reply("❌ The media could not be downloaded or WhatsApp rejected the send. No success was reported.");
      }
    }
  }
];

export default commands;
