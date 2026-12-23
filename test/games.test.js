import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import gamesCommand from "../commands/games.js";
import { buildHtmlAppContent, HTML_APP_PRIMITIVE } from "../lib/whatsapp-html-app.js";
import theme from "../config/theme.config.js";
import { buildMenu } from "../lib/menu.js";

const htmlPath = fileURLToPath(new URL("../games/toluwalase-arcade.html", import.meta.url));

test("arcade command is part of Fun Games and retains its aliases", () => {
  assert.equal(gamesCommand.name, "games");
  assert.deepEqual(gamesCommand.aliases, ["arcade", "minigames"]);
  assert.equal(gamesCommand.category, "Fun Games");
  const funGames = theme.sections.find(section => section.key === "Fun Games");
  assert.ok(funGames.commandNames.includes("games"));
  const menu = buildMenu({ commands: [gamesCommand], theme, config: { prefix: "!" } });
  assert.match(menu, /FUN GAMES[\s\S]*!games/);
  assert.doesNotMatch(menu, /GAMES COMMANDS/);
});

test("command sends the self-contained arcade HTML inline", async () => {
  const source = await readFile(fileURLToPath(new URL("../commands/games.js", import.meta.url)), "utf8");
  assert.match(source, /sendHtmlApp\(ctx\.sock, ctx\.jid, markup/);
  assert.match(source, /bypassDownload:\s*true/);
  assert.match(source, /maxBytes:\s*256\s*\*\s*1024/);
});

test("rich HTML app envelope contains WhatsApp rendering metadata and title preview", () => {
  const responseId = randomUUID();
  const message = buildHtmlAppContent("<!doctype html><html><body>game</body></html>", {
    title: "TOLUWALASE XMD ARCADE",
    responseId
  });
  const rich = message.botForwardedMessage.message.richResponseMessage;
  const decoded = JSON.parse(Buffer.from(rich.unifiedResponse.data, "base64").toString("utf8"));
  assert.equal(message.messageContextInfo.botMetadata.botResponseId, responseId);
  assert.equal(decoded.response_id, responseId);
  assert.equal(decoded.sections[0].view_model.primitive.__typename, HTML_APP_PRIMITIVE);
  assert.equal(decoded.sections[0].view_model.primitive.payload.includes("<body>game</body>"), true);
  assert.deepEqual(rich.submessages, [{ messageType: 2, messageText: "TOLUWALASE XMD ARCADE" }]);
  assert.equal(rich.contextInfo.forwardedAiBotMessageInfo.botJid, "867051314767696@bot");
  assert.equal(rich.contextInfo.isForwarded, false);
});

test("Velocity Run and Space Rush contain complete playable canvas games", async () => {
  const html = await readFile(htmlPath, "utf8");
  for (const phrase of ["VELOCITY RUN", "SPACE RUSH", "chooseCar", "chooseSpace", "carSprite(", "drawRoad(", "updateCar(", "drawSpaceGame(", "updateSpace(", "data-control", "data-difficulty", "requestAnimationFrame", "pointerdown", "pointermove", "STEER LEFT", "THRUST", "ASTEROIDS", "PLAY AGAIN"]) {
    assert.ok(html.includes(phrase), "Missing arcade feature: " + phrase);
  }
  assert.ok(html.includes("<canvas") && html.includes("</canvas>"));
  assert.ok(html.includes("<script>") && html.includes("</script>"));
  assert.ok(!html.includes("https://") && !html.includes("http://"));
  assert.ok(html.length < 256 * 1024);
  const ids = [...html.matchAll(/id="([^"]+)"/g)].map(match => match[1]);
  assert.equal(ids.length, new Set(ids).size, "Duplicate HTML IDs");
});

test("both games expose separate directional buttons and three difficulty settings", async () => {
  const html = await readFile(htmlPath, "utf8");
  assert.match(html, /id="carControls"[\s\S]*?data-control="left"[\s\S]*?data-control="right"/);
  assert.match(html, /id="spaceControls"[\s\S]*?data-control="left"[\s\S]*?data-control="right"/);
  for (const level of ["easy", "normal", "hard"]) assert.ok(html.includes('data-difficulty="' + level + '"'));
});
