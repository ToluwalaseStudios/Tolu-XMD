import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import gamesCommand from "../commands/games.js";

const htmlPath = fileURLToPath(new URL("../games/toluwalase-arcade.html", import.meta.url));

test("Space Rush command is registered as a Games command", () => {
  assert.equal(gamesCommand.name, "games");
  assert.deepEqual(gamesCommand.aliases, ["arcade", "minigames"]);
  assert.equal(gamesCommand.category, "Games");
});

test("Space Rush is delivered through WhatsApp's interactive inline HTML app", async () => {
  const source = await readFile(fileURLToPath(new URL("../commands/games.js", import.meta.url)), "utf8");
  assert.match(source, /import \{ sendHtmlApp \} from ["']\.\.\/lib\/whatsapp-html-app\.js["']/);
  assert.match(source, /sendHtmlApp\(ctx\.sock, ctx\.jid, markup/);
  assert.match(source, /height:\s*680/);
  assert.match(source, /bypassDownload:\s*true/);
  assert.doesNotMatch(source, /mimetype:\s*["']text\/html["']/);
  assert.doesNotMatch(source, /document:\s*Buffer\.from/);
});

test("Space Rush matches the compact in-chat layout and remains fully playable", async () => {
  const html = await readFile(htmlPath, "utf8");
  for (const phrase of [
    "Space Rush", "KILLS", "COMBO", "COINS", "sr-score", "sr-best",
    "DESTROYED", "TAP TO RESTART", "data-move", "pointerdown",
    "pointermove", "requestAnimationFrame", "shipDraw(", "rockDraw(",
    "sendHtmlApp", "height:680px"
  ]) {
    assert.ok(html.includes(phrase), "Missing Space Rush feature: " + phrase);
  }
  assert.ok(!html.includes("VELOCITY RUN") && !html.includes("Memory Matrix"));
  assert.ok(!html.includes("https://") && !html.includes("http://"), "Game must not rely on network assets.");
  assert.ok(Buffer.byteLength(html, "utf8") < 256 * 1024);
});
