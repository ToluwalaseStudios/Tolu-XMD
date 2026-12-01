import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import gamesCommand from "../commands/games.js";

const htmlPath = fileURLToPath(new URL("../games/toluwalase-arcade.html", import.meta.url));

test("arcade command is registered as a Games command", () => {
  assert.equal(gamesCommand.name, "games");
  assert.deepEqual(gamesCommand.aliases, ["arcade", "minigames"]);
  assert.equal(gamesCommand.category, "Games");
});

test("arcade is delivered as an inline WhatsApp game, not an HTML attachment", async () => {
  const source = await readFile(fileURLToPath(new URL("../commands/games.js", import.meta.url)), "utf8");
  assert.match(source, /sendHtmlApp\(/);
  assert.match(source, /height:\s*680/);
  assert.doesNotMatch(source, /document:\s*html|fileName:\s*["'].*\.html/);
});

test("inline arcade contains two detailed touch-controlled games", async () => {
  const html = await readFile(htmlPath, "utf8");
  for (const phrase of [
    "VELOCITY RUN", "SPACE RUSH", "carSprite(", "asteroid(", "drawShip(",
    "STEER LEFT", "BRAKE", "THRUST", "pointerdown", "pointermove",
    "Asteroid impact", "Traffic collision", "data-difficulty", "difficultySettings",
    "spaceMaxRocks", "pulseTimer", "STEER LEFT", "EASY", "NORMAL", "HARD",
    "height:100dvh", "trafficMaxCount", "fireTimer", "ship.bullets", "DESTROY ASTEROIDS"
  ]) {
    assert.ok(html.includes(phrase), "Missing game feature: " + phrase);
  }
  assert.ok(!html.includes("https://") && !html.includes("http://"), "Inline game must not rely on network assets.");
  assert.ok(Buffer.byteLength(html, "utf8") < 256 * 1024, "Inline game must fit WhatsApp's 256 KB markup limit.");
  assert.ok(html.includes("@media(max-height:700px)"), "The arcade controls should compact on shorter phone screens.");
  assert.ok(html.includes("g.fillRect(29,65,302,455)"), "The highway should use a straight, parallel road instead of a pinched perspective.");
  assert.ok(!html.includes("Neon Snake") && !html.includes("Memory Matrix"), "The old low-quality placeholder games must be removed.");
});
