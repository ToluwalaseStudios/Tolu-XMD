import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sendHtmlApp } from "../lib/whatsapp-html-app.js";

const directory = path.dirname(fileURLToPath(import.meta.url));
const arcadePath = path.resolve(directory, "../games/toluwalase-arcade.html");

const gamesCommand = {
  name: "games",
  aliases: ["arcade", "minigames"],
  category: "Games",
  description: "Play realistic touchscreen arcade games directly inside WhatsApp on Android.",
  run: async ctx => {
    const markup = await readFile(arcadePath, "utf8");
    await sendHtmlApp(ctx.sock, ctx.jid, markup, {
      title: "♛ TOLUWALASE XMD ARCADE",
      height: 680,
      maxBytes: 256 * 1024,
      bypassDownload: true
    });
  }
};

export default gamesCommand;
