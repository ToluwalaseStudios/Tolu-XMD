import { buildMenu } from "../lib/menu.js";
import { triviaStore } from "../lib/trivia-store.js";

function formatDuration(seconds) {
  let remaining = Math.max(0, Math.floor(Number(seconds) || 0));
  const days = Math.floor(remaining / 86400);
  remaining %= 86400;
  const hours = Math.floor(remaining / 3600);
  remaining %= 3600;
  const minutes = Math.floor(remaining / 60);
  const secs = remaining % 60;
  const parts = [];
  if (days) parts.push(days + "d");
  if (hours) parts.push(hours + "h");
  if (minutes) parts.push(minutes + "m");
  if (secs || !parts.length) parts.push(secs + "s");
  return parts.join(" ");
}

function messageTimestampMs(message) {
  const raw = message && message.messageTimestamp;
  const value = raw && typeof raw.toNumber === "function" ? raw.toNumber() : Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value > 1000000000000 ? value : value * 1000;
}

function ownerNumber(config) {
  const owners = Array.isArray(config.ownerNumbers) ? config.ownerNumbers : [];
  return String(owners[0] || "").replace(/\D/g, "");
}

const commands = [
  {
    name: "menu",
    aliases: ["helpme"],
    category: "General",
    description: "Show the branded Toluwalase-XMD menu and available command sections.",
    allowInPrivateMode: true,
    run: async ctx => {
      if (ctx.mode === "private" && !ctx.owner) {
        if (!String(ctx.jid || "").endsWith("@g.us") ||
            !(await triviaStore.isGroupEnabled(ctx.jid))) {
          await ctx.reply("🔒 The bot is in Private mode. Only the Trivia menu is available in groups enabled by the owner.");
          return;
        }
        await ctx.reply([
          "╭━━〔 🧠 𝕿𝖔𝖑𝖚𝖜𝖆𝖑𝖆𝖘𝖊 𝐌𝐄𝐍𝐔 〕━━┈⊷",
          "┃ *TRIVIA ARENA*",
          "┃ ◈ " + ctx.config.prefix + "trivia",
          "┃",
          "┃ Open the group quiz arena, choose a subject and compete for the current game's leaderboard.",
          "╰━━━━━━━━━━━━━━━━━━⬣",
          "⚡ POWERED BY TOLUWALASE STUDIOS"
        ].join("\n"));
        return;
      }
      let menu = buildMenu({ commands: ctx.commands, config: ctx.config, theme: ctx.theme });
      menu = menu.replace(/^([^\\n]*)\\n/, "$1\\n┃ ✦ Uptime: " + formatDuration(process.uptime()) + "\\n");
      if (ctx.config.imageUrl) {
        try {
          await ctx.send({
            text: menu,
            contextInfo: {
              externalAdReply: {
                title: String(ctx.theme?.botTitle || ctx.config.name || "Toluwalase XMD"),
                body: String(ctx.theme?.footer || "POWERED BY TOLUWALASE STUDIOS"),
                mediaType: 1,
                thumbnailUrl: ctx.config.imageUrl,
                sourceUrl: ctx.config.botUrl || ctx.config.imageUrl,
                renderLargerThumbnail: true
              }
            }
          });
          return;
        } catch (error) {
          console.warn("Toluwalase-XMD menu preview could not be sent; using the full text menu:", error?.message || error);
        }
      }
      await ctx.reply(menu);
    }
  },
  {
    name: "help",
    aliases: ["commands", "cmds"],
    category: "General",
    description: "List registered commands and their descriptions.",
    run: async ctx => {
      const rows = (ctx.commands || [])
        .filter(command => !command.hidden)
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(command => ctx.config.prefix + command.name + (command.description ? " — " + command.description : ""));
      const header = "📚 Toluwalase-XMD HELP\n" + rows.length + " registered commands\n\n";
      const chunks = [];
      let current = header;
      for (const row of rows) {
        if (current.length + row.length + 1 > 3300) {
          chunks.push(current.trimEnd());
          current = "📚 Toluwalase-XMD HELP (continued)\n\n";
        }
        current += row + "\n";
      }
      if (current.trim()) chunks.push(current.trimEnd());
      for (const chunk of chunks) await ctx.reply(chunk);
    }
  },
  {
    name: "disappeartext",
    aliases: ["dtext"],
    category: "General",
    description: "Send text that deletes after your reaction or a custom timer.",
    run: async ctx => {
      const input = String(ctx.args || "").trim();
      const reactionMatch = input.match(/^react(?:\s+(\d+)\s*([smh]))?\s+([\s\S]+)$/i);
      const timerMatch = input.match(/^(\d+)\s*([smh])\s+([\s\S]+)$/i);
      const match = reactionMatch || timerMatch;

      if (!match || !match[match.length - 1]?.trim()) {
        await ctx.reply([
          "Usage:",
          ctx.config.prefix + "disappeartext react Your message",
          ctx.config.prefix + "disappeartext react 10m Your message",
          ctx.config.prefix + "disappeartext 30s Your message",
          "",
          "React to the sent message yourself to delete it. Or choose a timer using s (seconds), m (minutes), or h (hours).",
          "A timer can also be added to react mode as a maximum waiting time."
        ].join("\n"));
        return;
      }

      const isReactionMode = Boolean(reactionMatch);
      const amount = Number(isReactionMode ? reactionMatch[1] : timerMatch[1]);
      const unit = String(isReactionMode ? reactionMatch[2] : timerMatch[2] || "").toLowerCase();
      const message = String(match[match.length - 1]).trim();
      const multipliers = { s: 1000, m: 60000, h: 3600000 };
      const timeoutMs = amount ? amount * multipliers[unit] : null;

      if (timeoutMs !== null && (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 30 * 86400000)) {
        await ctx.reply("Choose a timer from 1 second up to 30 days.");
        return;
      }
      if (isReactionMode && !ctx.trackDisappearingMessage) {
        await ctx.reply("This runtime does not support reaction-triggered deletion. Please update the bot files.");
        return;
      }

      const sent = await ctx.sock.sendMessage(ctx.jid, { text: message });
      if (!sent?.key?.id || sent.key.fromMe !== true) {
        await ctx.reply("The message was sent, but WhatsApp did not return a usable message ID, so automatic deletion could not be registered.");
        return;
      }

      if (typeof ctx.trackDisappearingMessage === "function") {
        ctx.trackDisappearingMessage({
          jid: ctx.jid,
          messageKey: sent.key,
          trigger: isReactionMode ? "reaction" : "timer",
          timeoutMs
        });
      } else if (timeoutMs !== null) {
        const timer = setTimeout(() => {
          void ctx.sock.sendMessage(ctx.jid, { delete: sent.key }).catch(error =>
            ctx.logger?.warn?.({ err: error, messageId: sent.key.id }, "Timed message deletion failed")
          );
        }, timeoutMs);
        timer.unref?.();
      }

      if (ctx.msg?.key?.fromMe === true && ctx.msg?.key?.id) {
        try {
          await ctx.sock.sendMessage(ctx.jid, { delete: ctx.msg.key });
        } catch (error) {
          ctx.logger?.debug?.({ err: error }, "Could not remove disappeartext command message");
        }
      }
    }
  },
  {
    name: "ping",
    category: "General",
    description: "Check bot responsiveness and estimated message response time.",
    run: async ctx => {
      const timestamp = messageTimestampMs(ctx.msg);
      const responseMs = timestamp === null ? null : Math.max(0, Date.now() - timestamp);
      await ctx.reply([
        "╭━━〔 🏓 Toluwalase-XMD · PONG 〕━━┈⊷",
        "┃ ✦ Status: " + (ctx.connectionOpen ? "Online 🟢" : "Connecting 🟡"),
        "┃ ✦ Response: " + (responseMs === null ? "Unavailable" : responseMs + " ms"),
        "┃ ✦ Uptime: " + formatDuration(process.uptime()),
        "┃ ✦ Version: " + ctx.config.version,
        "╰━━━━━━━━━━━━━━━━━━━━━━┈⊷"
      ].join("\n"));
    }
  },
  {
    name: "alive",
    aliases: ["uptime"],
    category: "General",
    description: "Show bot status, mode and uptime.",
    run: async ctx => {
      await ctx.reply(
        "✅ " + ctx.config.name + " is " + (ctx.connectionOpen ? "online." : "connecting.") +
        "\n🔐 Mode: " + String(ctx.mode || "public").toUpperCase() +
        "\n⏱️ Uptime: " + formatDuration(process.uptime()) +
        "\n⚡ Powered by " + ctx.config.ownerName
      );
    }
  },
  {
    name: "owner",
    category: "General",
    description: "Show Toluwalase Studios owner details.",
    run: async ctx => {
      const number = ownerNumber(ctx.config);
      await ctx.reply(
        "👑 Owner: " + ctx.config.ownerName +
        (number ? "\n📱 Owner number: +" + number : "")
      );
    }
  },
  {
    name: "support",
    category: "General",
    description: "Show support guidance for Toluwalase-XMD.",
    run: async ctx => {
      await ctx.reply(
        "🛟 " + ctx.config.name + " Support\nFor setup help or bug reports, contact " +
        ctx.config.ownerName + "."
      );
    }
  },
  {
    name: "time",
    category: "General",
    description: "Show the current server time in Nigeria.",
    run: async ctx => {
      const value = new Intl.DateTimeFormat("en-NG", {
        timeZone: "Africa/Lagos",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: true
      }).format(new Date());
      await ctx.reply("🕒 Nigeria time: " + value);
    }
  },
  {
    name: "date",
    category: "General",
    description: "Show the current date in Nigeria.",
    run: async ctx => {
      const value = new Intl.DateTimeFormat("en-NG", {
        timeZone: "Africa/Lagos",
        weekday: "long",
        day: "2-digit",
        month: "long",
        year: "numeric"
      }).format(new Date());
      await ctx.reply("📅 Date in Nigeria: " + value);
    }
  },
  {
    name: "version",
    category: "General",
    description: "Show Toluwalase-XMD version and connection status.",
    run: async ctx => {
      await ctx.reply(
        "🤖 " + ctx.config.name + " v" + ctx.config.version +
        "\n🟢 Status: " + (ctx.connectionOpen ? "Online" : "Connecting") +
        "\n🔐 Mode: " + String(ctx.mode || "public").toUpperCase() +
        "\n📦 Baileys: official WhiskeySockets npm package"
      );
    }
  },
  {
    name: "jid",
    aliases: ["id"],
    category: "General",
    description: "Show the current chat and message sender IDs.",
    run: async ctx => {
      await ctx.reply(
        "💬 Chat ID: " + ctx.jid +
        "\n👤 Sender ID: " + (ctx.senderJid || "Unavailable")
      );
    }
  },
  {
    name: "whoami",
    category: "General",
    description: "Show your WhatsApp sender information.",
    run: async ctx => {
      await ctx.reply(
        "👤 Name: " + (ctx.msg?.pushName || "Unknown") +
        "\n🆔 Your ID: " + (ctx.senderJid || "Unavailable") +
        "\n👑 Owner: " + (ctx.owner ? "Yes" : "No")
      );
    }
  }
];

export default commands;
