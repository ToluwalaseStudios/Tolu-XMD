import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const directory = path.dirname(fileURLToPath(import.meta.url));
const arcadePath = path.resolve(directory, "../games/toluwalase-arcade.html");

const gamesCommand = {
  name: "games",
  aliases: ["arcade", "minigames"],
  category: "Games",
  description: "Get the full-screen touchscreen Toluwalase XMD arcade.",
  run: async ctx => {
    const game = await readFile(arcadePath, "utf8");
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<meta name="theme-color" content="#07111d">
<title>Toluwalase XMD Arcade</title>
</head>
<body>${game}</body>
</html>`;
    await ctx.send({
      document: Buffer.from(html, "utf8"),
      mimetype: "text/html",
      fileName: "Toluwalase-XMD-Arcade.html",
      caption: "🎮 *TOLUWALASE XMD ARCADE*\n\nOpen the attached game in your phone's browser for full-screen play. The controls are interactive and the games work offline."
    });
  }
};

export default gamesCommand;
