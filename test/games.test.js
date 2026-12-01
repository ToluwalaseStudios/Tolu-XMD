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

test("arcade file contains three touch-friendly offline games", async () => {
  const html = await readFile(htmlPath, "utf8");
  for (const phrase of ["Space Defender", "Neon Snake", "Memory Matrix", "pointerdown", "pointermove", "OFFLINE PLAY", "map(symbol=>({symbol,open:false,matched:false}))", "cards[first].symbol===c.symbol"]) {
    assert.ok(html.includes(phrase), "Missing arcade feature: " + phrase);
  }
  assert.ok(!html.includes("https://") && !html.includes("http://"), "Arcade should not require remote assets or services.");
});
