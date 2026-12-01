import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const directory = path.dirname(fileURLToPath(import.meta.url));
const arcadePath = path.resolve(directory, "../games/toluwalase-arcade.html");

const gamesCommand = {
  name: "games",
  aliases: ["arcade", "minigames"],
  category: "Games",
  description: "Get the touchscreen Toluwalase XMD arcade with three offline games.",
  run: async ctx => {
    const html = await readFile(arcadePath);
    await ctx.send({
      document: html,
      mimetype: "text/html",
      fileName: "Toluwalase-XMD-Arcade.html",
      caption: "🎮 *TOLUWALASE XMD ARCADE*\n\nThree touchscreen games in one file: Space Defender, Neon Snake and Memory Matrix. Download the file and open it with your phone's browser. It works offline."
    });
  }
};

export default gamesCommand;
