import { isOwnerPersonalDm } from "./owner-tools.js";
import { getBrainstormGroups, setBrainstormGroup } from "../lib/brainstorm-settings.js";

async function fetchGroups(ctx) {
  if (typeof ctx.sock?.groupFetchAllParticipating !== "function") {
    throw new Error("WhatsApp group list is not available on this connection.");
  }
  const result = await ctx.sock.groupFetchAllParticipating();
  return Object.entries(result || {})
    .map(([jid, metadata]) => ({
      jid,
      name: String(metadata?.subject || "Unnamed group").replace(/[\r\n]/g, " ").trim()
    }))
    .filter(group => group.jid.endsWith("@g.us"))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function requireOwnerDm(ctx) {
  if (isOwnerPersonalDm(ctx)) return true;
  void ctx.reply("This control is available only in the bot owner's personal DM.");
  return false;
}

export default {
  name: "brainstorm",
  aliases: ["brainstormai"],
  category: "Owner",
  description: "Manage Brainstorm AI for selected WhatsApp groups.",
  allowInPrivateMode: true,
  run: async ctx => {
    if (!requireOwnerDm(ctx)) return;
    const args = String(ctx.args || "").trim().toLowerCase();
    if (!args || args === "help") {
      return ctx.reply([
        "*BRAINSTORM AI*",
        "brainstorm groups — show your groups",
        "brainstorm on 1 — enable group 1",
        "brainstorm off 1 — disable group 1",
        "brainstorm list — show enabled groups"
      ].join("\n"));
    }

    if (args === "groups") {
      const groups = await fetchGroups(ctx);
      if (!groups.length) return ctx.reply("I couldn't find any joined groups.");
      const lines = groups.slice(0, 50).map((group, index) =>
        (index + 1) + ". " + group.name
      );
      return ctx.reply("*YOUR GROUPS*\n\n" + lines.join("\n") +
        (groups.length > 50 ? "\n\nShowing the first 50 groups." : ""));
    }

    if (args === "list" || args === "status") {
      const enabled = new Set(await getBrainstormGroups());
      const groups = await fetchGroups(ctx);
      const active = groups.filter(group => enabled.has(group.jid));
      if (!active.length) return ctx.reply("Brainstorm AI is currently off in all groups.");
      return ctx.reply("*BRAINSTORM AI — ENABLED GROUPS*\n\n" +
        active.map(group => "• " + group.name).join("\n"));
    }

    const match = /^(on|off)\s+(\d{1,3})$/.exec(args);
    if (!match) {
      return ctx.reply("Use: brainstorm groups, brainstorm on 1, brainstorm off 1, or brainstorm list.");
    }

    const groups = await fetchGroups(ctx);
    const index = Number(match[2]) - 1;
    if (index < 0 || index >= groups.length || index >= 50) {
      return ctx.reply("That group number isn't in the current group list. Send brainstorm groups to refresh it.");
    }

    const selected = groups[index];
    const enabled = match[1] === "on";
    await setBrainstormGroup(selected.jid, enabled);
    return ctx.reply("Brainstorm AI is now " + (enabled ? "ON" : "OFF") +
      " in *" + selected.name + "*.");
  }
};
