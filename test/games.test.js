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

test("arcade is delivered through WhatsApp's interactive inline HTML app", async () => {
  const source = await readFile(fileURLToPath(new URL("../commands/games.js", import.meta.url)), "utf8");
  assert.match(source, /import \{ sendHtmlApp \} from ["']\.\.\/lib\/whatsapp-html-app\.js["']/);
  assert.match(source, /sendHtmlApp\(ctx\.sock, ctx\.jid, markup/);
  assert.match(source, /height:\s*680/);
  assert.match(source, /bypassDownload:\s*true/);
  assert.doesNotMatch(source, /mimetype:\s*["']text\/html["']/);
  assert.doesNotMatch(source, /document:\s*Buffer\.from/);
});

test("arcade contains responsive playable touch games with offline assets", async () => {
  const html = await readFile(htmlPath, "utf8");
  for (const phrase of [
    "VELOCITY RUN", "SPACE RUSH", "carSprite(", "asteroid(", "drawShip(",
    "STEER LEFT", "BRAKE", "THRUST", "pointerdown", "pointermove",
    "Asteroid impact", "Traffic collision", "data-difficulty", "difficultySettings",
    "spaceMaxRocks", "pulseTimer", "EASY", "NORMAL", "HARD",
    "height:100%;min-height:0;max-height:100%", "trafficMaxCount", "fireTimer", "ship.bullets", "DESTROY ASTEROIDS"
  ]) {
    assert.ok(html.includes(phrase), "Missing game feature: " + phrase);
  }
  assert.ok(!html.includes("https://") && !html.includes("http://"), "Game must not rely on network assets.");
  assert.ok(Buffer.byteLength(html, "utf8") < 256 * 1024, "Game must remain lightweight.");
  assert.ok(html.includes("@media(max-height:700px)"), "Controls should compact on shorter phone screens.");
  assert.ok(!html.includes("height:100dvh") && !html.includes("height:100vh"), "Game must size itself to the fixed WhatsApp inline-app viewport, not the outer phone viewport.");
  assert.ok(html.includes("height:100%;min-height:0;max-height:100%"), "Arcade shell must fit entirely inside the WhatsApp app viewport.");
  assert.ok(html.includes("g.fillRect(29,65,302,455)"), "Highway should use a straight, parallel road.");
  assert.ok(!html.includes("Neon Snake") && !html.includes("Memory Matrix"), "Old placeholder games must remain removed.");
});

test("arcade reserves visible rows for movement and difficulty controls inside the fixed WhatsApp viewport", async () => {
  const html = await readFile(htmlPath, "utf8");
  assert.match(html, /grid-template-rows:\s*auto auto minmax\(0,1fr\) auto auto auto/);
  assert.match(html, /#arcade \.controls\{min-height:46px;flex:none\}/);
  assert.match(html, /#arcade #difficultyBar\{min-height:32px;flex:none\}/);
  assert.match(html, /\.controls\{[^}]*display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(html, /id="carControls"[\s\S]*?STEER LEFT[\s\S]*?BRAKE[\s\S]*?STEER RIGHT/);
  assert.match(html, /id="spaceControls"[\s\S]*?LEFT[\s\S]*?THRUST[\s\S]*?RIGHT/);
  assert.match(html, /id="difficultyBar"[\s\S]*?EASY[\s\S]*?NORMAL[\s\S]*?HARD/);
  assert.match(html, /chooseCar'\)\.onclick/);
  assert.match(html, /chooseSpace'\)\.onclick/);
});
