import { setBotPrefix, getBotPrefix, getBotMode, setBotMode } from "../lib/bot-settings.js";
import { normalizePhoneNumber } from "../lib/owner-utils.js";

function isOwnerPersonalDm(ctx) {
  if (!ctx.owner) return false;
  const chat = String(ctx.jid || "");
  if (chat.endsWith("@g.us") || chat.endsWith("@broadcast")) return false;

  const chatNumber = normalizePhoneNumber(chat.split("@")[0].split(":")[0]);
  const senderNumber = normalizePhoneNumber(ctx.senderJid);
  return Boolean(chatNumber && senderNumber && chatNumber === senderNumber);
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
  description: "Change the WhatsApp profile name of the bot's own account.",
  run: async ctx => {
    if (!requireOwnerPersonalDm(ctx)) return;
    const name = String(ctx.args || "").trim();
    if (!name) {
      return ctx.reply("Usage: " + ctx.config.prefix + "setname <new profile name>");
    }
    if (name.length > 25) {
      return ctx.reply("❌ WhatsApp profile names can contain up to 25 characters.");
    }
    if (typeof ctx.sock?.updateProfileName !== "function") {
      return ctx.reply("❌ This Baileys connection does not support profile-name updates.");
    }
    try {
      await ctx.sock.updateProfileName(name);
      return ctx.reply("✅ *PROFILE NAME UPDATED*\n\nNew name: " + name);
    } catch (error) {
      return ctx.reply("❌ Could not update the WhatsApp profile name: " +
        String(error?.message || "WhatsApp rejected the update.").slice(0, 180));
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
