import { downloadMediaMessage } from "@whiskeysockets/baileys";

const PREFIX_CATEGORY = "General";

function parseDuration(value) {
  const match = String(value || "").trim().match(/^(\d+)\s*([smhd])$/i);
  if (!match) return null;
  const multiplier = { s: 1, m: 60, h: 3600, d: 86400 }[match[2].toLowerCase()];
  const seconds = Number(match[1]) * multiplier;
  return Number.isSafeInteger(seconds) && seconds >= 1 && seconds <= 30 * 86400
    ? seconds
    : null;
}

function formatDuration(seconds) {
  let left = seconds;
  const parts = [];
  for (const [unit, size] of [["d", 86400], ["h", 3600], ["m", 60], ["s", 1]]) {
    const count = Math.floor(left / size);
    if (count) parts.push(count + unit);
    left %= size;
  }
  return parts.join(" ") || "0s";
}

function isOwnerDm(ctx) {
  return Boolean(ctx.owner) && !String(ctx.jid || "").endsWith("@g.us") &&
    (String(ctx.jid || "").endsWith("@s.whatsapp.net") ||
     String(ctx.jid || "").endsWith("@lid"));
}

function mediaKind(message) {
  for (const kind of ["imageMessage", "videoMessage", "audioMessage", "documentMessage", "stickerMessage"]) {
    if (message?.[kind]) return [kind, message[kind]];
  }
  return null;
}

const commands = [
  {
    name: "groupjid",
    aliases: ["groupid", "getgroupjid", "findgroup", "grouplist", "listgroups"],
    category: "Group Tools",
    description: "Find WhatsApp group names and JIDs privately from the owner's bot DM.",
    run: async ctx => {
      if (!isOwnerDm(ctx)) {
        await ctx.reply("🔒 Use this owner-only command in your private DM with the bot. It never posts in a group.");
        return;
      }
      if (typeof ctx.sock.groupFetchAllParticipating !== "function") {
        await ctx.reply("❌ This Baileys connection does not expose group-list retrieval. Update the bot's Baileys runtime before using this command.");
        return;
      }
      try {
        const groupsByJid = await ctx.sock.groupFetchAllParticipating();
        const groups = Object.entries(groupsByJid || {})
          .filter(([jid]) => String(jid).endsWith("@g.us"))
          .map(([jid, metadata]) => ({
            jid,
            name: String(metadata?.subject || metadata?.name || "Unnamed group").trim()
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
        if (!groups.length) {
          await ctx.reply("No WhatsApp groups were returned for this bot account. Make sure the bot is a member of the group and connected.");
          return;
        }
        const query = String(ctx.args || "").trim().toLowerCase();
        const matches = query
          ? groups.filter(group => group.name.toLowerCase().includes(query) || group.jid.toLowerCase() === query)
          : groups;
        if (!matches.length) {
          await ctx.reply("No group matched: " + String(ctx.args || "").trim() + "\nTry part of the group's exact WhatsApp name, or use " + ctx.config.prefix + "groupjid to list the groups.");
          return;
        }
        if (query && matches.length === 1) {
          const group = matches[0];
          await ctx.reply("╭━━〔 🔎 GROUP FOUND 〕━━┈⊷\n┃ Name: " + group.name + "\n┃ Group JID:\n" + group.jid + "\n╰━━━━━━━━━━━━━━━━━━⬣\nUse privately: " + ctx.config.prefix + "disappearchat " + group.jid + " 1d");
          return;
        }
        const shown = matches.slice(0, 35);
        const lines = shown.map((group, index) => (index + 1) + ". " + group.name + "\n   " + group.jid);
        const header = query ? "🔎 *Matching groups (" + matches.length + ")*\n" : "📋 *Groups this bot belongs to (" + groups.length + ")*\n";
        const suffix = matches.length > shown.length
          ? "\n…and " + (matches.length - shown.length) + " more. Search by part of a group name to narrow the list."
          : "\n\nSearch one group by name: " + ctx.config.prefix + "groupjid <group name>";
        let message = header;
        for (const line of lines) {
          if (message.length + line.length + 2 > 3300) {
            await ctx.reply(message.trim());
            message = header;
          }
          message += line + "\n";
        }
        if (message.trim() !== header.trim()) await ctx.reply(message.trim());
        if (matches.length > shown.length) await ctx.reply(suffix.trim());
      } catch (error) {
        ctx.logger?.warn?.({ err: error }, "Private group JID lookup failed");
        await ctx.reply("❌ Could not retrieve the bot's group list. Check that WhatsApp is connected and try again.");
      }
    }
  },

  {
    name: "disappearchat",
    aliases: ["chatdisappear", "disappearall"],
    category: PREFIX_CATEGORY,
    description: "Set or turn off a custom disappearing-message timer for a chosen chat.",
    run: async ctx => {
      if (!isOwnerDm(ctx)) {
        await ctx.reply("🔒 Use this owner-only command in your private DM with the bot.");
        return;
      }
      const match = String(ctx.args || "").trim().match(/^((?:\+?\d{8,15})|(?:[\d-]+@g\.us))\s+(off|\d+\s*[smhd])$/i);
      if (!match) {
        await ctx.reply("Usage: " + ctx.config.prefix + "disappearchat <phone-number|group-JID> <time|off>\nExamples: " + ctx.config.prefix + "disappearchat 2348012345678 30m\n" + ctx.config.prefix + "disappearchat 120363000000000000@g.us 1d\nUse off to disable the chat timer. Time: s, m, h, d (up to 30 days). Find a group JID privately with " + ctx.config.prefix + "groupjid.");
        return;
      }
      const destination = match[1].toLowerCase();
      const isGroup = destination.endsWith("@g.us");
      const number = destination.replace(/\D/g, "");
      const target = isGroup ? destination : number + "@s.whatsapp.net";
      const seconds = /^off$/i.test(match[2]) ? false : parseDuration(match[2]);
      if (seconds === null) {
        await ctx.reply("Choose 1 second to 30 days, or use off.");
        return;
      }
      try {
        await ctx.sock.sendMessage(target, { disappearingMessagesInChat: seconds });
        await ctx.reply("✅ Chat disappearing messages " + (seconds === false ? "turned off" : "set to " + formatDuration(seconds)) + " for " + (isGroup ? "group " + target : "+" + number) + ". This is a WhatsApp chat-wide setting; supported timer choices may be limited by WhatsApp.");
      } catch (error) {
        ctx.logger?.warn?.({ err: error, target }, "Chat disappearing timer update failed");
        await ctx.reply("❌ WhatsApp could not update that chat's disappearing-message setting.");
      }
    }
  },
  {
    name: "disappearmedia",
    aliases: ["fade-media", "dmedia"],
    category: PREFIX_CATEGORY,
    description: "Send replied-to photo, video, audio, document or sticker with a custom expiry timer.",
    run: async ctx => {
      if (!isOwnerDm(ctx)) {
        await ctx.reply("🔒 Use this owner-only command in your private DM with the bot.");
        return;
      }
      const match = String(ctx.args || "").trim().match(/^(\+?\d{8,15})\s+(\d+\s*[smhd])(?:\s+([\s\S]*))?$/i);
      if (!match) {
        await ctx.reply("Reply to a media message in this private bot chat, then send:\n" + ctx.config.prefix + "disappearmedia <phone-number> <time> [caption]\nExample: " + ctx.config.prefix + "disappearmedia 2348012345678 5m Temporary photo");
        return;
      }
      const seconds = parseDuration(match[2]);
      if (!seconds) {
        await ctx.reply("Choose a custom expiry from 1 second up to 30 days.");
        return;
      }
      const contextInfo = ctx.msg?.message?.extendedTextMessage?.contextInfo ||
        ctx.msg?.message?.imageMessage?.contextInfo ||
        ctx.msg?.message?.videoMessage?.contextInfo;
      const stanzaId = contextInfo?.stanzaId;
      const quoted = stanzaId
        ? ctx.getMessageByKey?.({
            remoteJid: ctx.jid,
            id: stanzaId,
            participant: contextInfo.participant
          })
        : null;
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
          logger: ctx.logger,
          reuploadRequest: ctx.sock.updateMediaMessage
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
        await ctx.reply("✅ Media sent to +" + number + " with a " + formatDuration(seconds) + " expiry. Your command and the original control-chat media were not forwarded.");
      } catch (error) {
        ctx.logger?.warn?.({ err: error, target }, "Custom-expiry media send failed");
        await ctx.reply("❌ The media could not be downloaded or sent. Try replying to the original media again.");
      }
    }
  }
];

export default commands;
