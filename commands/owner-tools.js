import { setBotPrefix, getBotPrefix, getBotMode, setBotMode } from "../lib/bot-settings.js";
import { normalizePhoneNumber } from "../lib/owner-utils.js";

export function isOwnerPersonalDm(ctx) {
  if (!ctx?.owner) return false;

  const key = ctx.msg?.key || {};
  const chatJid = String(ctx.jid || key.remoteJid || "").trim().toLowerCase();
  if (!chatJid || chatJid.endsWith("@g.us") || chatJid.endsWith("@broadcast") ||
      chatJid === "status@broadcast" || chatJid === "newsletter") return false;

  // WhatsApp may address a one-to-one chat using an LID while exposing the
  // corresponding phone JID separately. Compare both identities rather than
  // treating the numeric part of an @lid as a phone number.
  const normalizeJid = value => {
    const jid = String(value || "").trim().toLowerCase();
    if (!jid.includes("@")) return "";
    const [local, ...domain] = jid.split("@");
    return local.split(":")[0] + "@" + domain.join("@");
  };
  const ownerJids = [
    ctx.senderJid,
    ctx.sock?.user?.id,
    ctx.sock?.user?.lid,
    key.senderPn
  ].map(normalizeJid).filter(Boolean);
  const chatJids = [
    chatJid,
    key.remoteJidAlt,
    key.participantAlt
  ].map(normalizeJid).filter(Boolean);

  if (chatJids.some(chat => ownerJids.includes(chat))) return true;

  // Phone-number equality is valid only for actual phone JIDs, never LIDs.
  const phone = jid => jid.endsWith("@s.whatsapp.net")
    ? jid.slice(0, -"@s.whatsapp.net".length).replace(/\\D/g, "")
    : "";
  const ownerPhones = new Set(ownerJids.map(phone).filter(Boolean));
  return chatJids.some(chat => {
    const number = phone(chat);
    return number && ownerPhones.has(number);
  });
}

function requireOwnerPersonalDm(ctx) {
  if (!isOwnerPersonalDm(ctx)) {
    void ctx.reply("⛔ This command is available only to the bot owner in their personal DM with the bot.");
    return false;
  }
  return true;
}

const setPrefixCommand = {
  name: "setprefix",
  category: "Owner",
  description: "Change the bot command prefix.",
  run: async ctx => {
    if (!ctx.owner) return ctx.reply("⛔ Only the bot owner can change the prefix.");
    const newPrefix = String(ctx.args || "").trim();
    if (!newPrefix) {
      const current = await getBotPrefix(ctx.config.prefix || "!");
      return ctx.reply("Current prefix: " + current + "\nUsage: " + current + "setprefix <new prefix>");
    }
    try {
      const prefix = await setBotPrefix(newPrefix);
      await ctx.reply("✅ *PREFIX UPDATED*\n\nNew prefix: " + prefix + "\nExample: " + prefix + "menu");
    } catch (error) { await ctx.reply("❌ " + error.message); }
  }
};

const modeCommand = {
  name: "mode",
  category: "Owner",
  description: "View or change public/private bot mode.",
  run: async ctx => {
    if (!ctx.owner) return ctx.reply("⛔ Only the bot owner can manage bot mode.");
    const requested = String(ctx.args || "").trim().toLowerCase();
    if (!requested) {
      const current = await getBotMode(ctx.config.defaultMode || "public");
      return ctx.reply("⚙️ *BOT MODE*\n\nCurrent mode: *" + current.toUpperCase() + "*\n\nUsage: " + ctx.config.prefix + "mode public\n        " + ctx.config.prefix + "mode private");
    }
    try {
      const mode = await setBotMode(requested);
      await ctx.reply("✅ *BOT MODE UPDATED*\n\nThe bot is now *" + mode.toUpperCase() + "*.");
    } catch (error) { await ctx.reply("❌ " + error.message); }
  }
};

const setNameCommand = {
  name: "setname",
  aliases: ["setprofilename", "setprofile"],
  category: "Owner",
  description: "Update the WhatsApp profile name of the bot account.",
  run: async ctx => {
    if (!ctx.owner) return ctx.reply("⛔ Only the bot owner can change the bot profile name.");
    const name = String(ctx.args || "").normalize("NFC").replace(/[\\u0000-\\u001f\\u007f]/g, " ").replace(/\\s+/g, " ").trim();
    if (!name) return ctx.reply("Usage: " + ctx.config.prefix + "setname <new profile name>");
    if ([...name].length > 25) return ctx.reply("❌ WhatsApp profile names can contain up to 25 characters.");
    const update = ctx.sock?.updateProfileName;
    if (typeof update !== "function") return ctx.reply("❌ The active WhatsApp connection does not expose the profile-name update method. Reconnect with the current Baileys build and retry.");
    try {
      await update.call(ctx.sock, name);
      return ctx.reply("✅ *PROFILE NAME UPDATE REQUEST ACCEPTED*\\n\\nNew name: " + name + "\\nIf WhatsApp has not refreshed it immediately, allow a short moment and check the bot profile again.");
    } catch (error) {
      const message = String(error?.data?.message || error?.output?.payload?.message || error?.message || "WhatsApp rejected the profile update.").replace(/[\\r\\n]+/g, " ").slice(0, 180);
      return ctx.reply("❌ Could not update the WhatsApp profile name: " + message);
    }
  }
};

const setBioCommand = {
  name: "setbio",
  aliases: ["setabout", "setdescription", "setstatus"],
  category: "Owner",
  description: "Change the WhatsApp About/bio on the bot's own account.",
  run: async ctx => {
    if (!requireOwnerPersonalDm(ctx)) return;
    const bio = String(ctx.args || "").trim();
    if (!bio) {
      return ctx.reply("Usage: " + ctx.config.prefix + "setbio <new bio or description>");
    }
    if (bio.length > 139) {
      return ctx.reply("❌ WhatsApp About text can contain up to 139 characters.");
    }
    if (typeof ctx.sock?.updateProfileStatus !== "function") {
      return ctx.reply("❌ This Baileys connection does not support About/bio updates.");
    }
    try {
      await ctx.sock.updateProfileStatus(bio);
      return ctx.reply("✅ *PROFILE BIO UPDATED*\n\nNew bio: " + bio);
    } catch (error) {
      return ctx.reply("❌ Could not update the WhatsApp bio: " +
        String(error?.message || "WhatsApp rejected the update.").slice(0, 180));
    }
  }
};

export default [setPrefixCommand, modeCommand, setNameCommand, setBioCommand];
