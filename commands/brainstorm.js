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
      name: String(metadata?.subject || "Unnamed group").replace(/[\\r\\n]/g, " ").trim()
    }))
    .filter(group => group.jid.endsWith("@g.us"))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function requireOwnerDm(ctx) {
  if (isOwnerPersonalDm(ctx)) return true;
  void ctx.reply("This control is available only in the bot owner's personal DM.");
  return false;
}

async function replyInChunks(ctx, title, lines, limit = 3200) {
  let message = title;
  for (const line of lines) {
    const addition = "\\n" + line;
    if (message.length + addition.length > limit && message !== title) {
      await ctx.reply(message);
      message = title + " (continued)";
    }
    message += addition;
  }
  if (message.length > title.length) return ctx.reply(message);
  return ctx.reply(title);
}

function normalizeName(value) {
  return String(value || "").trim().replace(/^["']|["']$/g, "").replace(/\\s+/g, " ").toLowerCase();
}

function findMatches(groups, query) {
  const wanted = normalizeName(query);
  if (!wanted) return [];
  const exact = groups.filter(group => normalizeName(group.name) === wanted);
  return exact.length ? exact : groups.filter(group => normalizeName(group.name).includes(wanted));
}

export default {
  name: "brainstorm",
  aliases: ["brainstormai"],
  category: "Owner",
  description: "Manage Brainstorm AI groups: list, search, enable or disable.",
  allowInPrivateMode: true,
  run: async ctx => {
    if (!requireOwnerDm(ctx)) return;
    const rawArgs = String(ctx.args || "").trim();
    const [actionRaw, ...rest] = rawArgs.split(/\\s+/);
    const action = String(actionRaw || "").toLowerCase();
    const target = rest.join(" ").trim();

    if (!rawArgs || action === "help") {
      return ctx.reply([
        "*BRAINSTORM AI — PRIVATE CONTROLS*",
        "brainstorm groups — list every joined group",
        "brainstorm find school — search group names",
        "brainstorm on 125 — enable group number 125",
        "brainstorm off 125 — disable group number 125",
        "brainstorm on Group Name — enable by name",
        "brainstorm off Group Name — disable by name",
        "brainstorm list — show enabled groups"
      ].join("\\n"));
    }

    if (action === "groups" || action === "find" || action === "search" ||
        action === "list" || action === "status" || action === "on" || action === "off") {
      const groups = await fetchGroups(ctx);

      if (action === "groups") {
        if (!groups.length) return ctx.reply("I couldn't find any joined groups.");
        return replyInChunks(ctx, "*YOUR GROUPS — use the number or name*", groups.map((group, index) =>
          (index + 1) + ". " + group.name
        ));
      }

      if (action === "find" || action === "search") {
        if (!target) return ctx.reply("Use: brainstorm find Group Name");
        const matches = findMatches(groups, target);
        if (!matches.length) return ctx.reply("No group name matched: *" + target + "*");
        const lines = matches.map(group => (groups.findIndex(item => item.jid === group.jid) + 1) + ". " + group.name);
        return replyInChunks(ctx, "*GROUP SEARCH RESULTS*", lines);
      }

      if (action === "list" || action === "status") {
        const enabled = new Set(await getBrainstormGroups());
        const active = groups.filter(group => enabled.has(group.jid));
        if (!active.length) return ctx.reply("Brainstorm AI is currently off in all groups.");
        return replyInChunks(ctx, "*BRAINSTORM AI — ENABLED GROUPS*", active.map(group => "• " + group.name));
      }

      if (!target) {
        return ctx.reply("Add a group number or name. Example: brainstorm on 125 or brainstorm on Group Name.");
      }

      let selected;
      if (/^\\d+$/.test(target)) {
        const index = Number(target) - 1;
        if (!Number.isSafeInteger(index) || index < 0 || index >= groups.length) {
          return ctx.reply("That group number isn't in the current list. Send brainstorm groups to refresh it.");
        }
        selected = groups[index];
      } else {
        const matches = findMatches(groups, target);
        if (!matches.length) return ctx.reply("No group name matched: *" + target + "*. Use brainstorm find " + target + ".");
        if (matches.length > 1) {
          const lines = matches.slice(0, 20).map(group =>
            (groups.findIndex(item => item.jid === group.jid) + 1) + ". " + group.name
          );
          return replyInChunks(ctx, "*MORE THAN ONE GROUP MATCHED — use its number*", lines);
        }
        selected = matches[0];
      }

      const enabled = action === "on";
      await setBrainstormGroup(selected.jid, enabled);
      return ctx.reply("Brainstorm AI is now " + (enabled ? "ON" : "OFF") +
        " in *" + selected.name + "*.");
    }

    return ctx.reply("Use brainstorm help to see the private controls.");
  }
};
