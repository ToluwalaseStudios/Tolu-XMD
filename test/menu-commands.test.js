import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import config from "../config/bot.config.js";
import theme from "../config/theme.config.js";
import { loadCommands } from "../handlers/command-loader.js";
import { buildMenu } from "../lib/menu.js";

test("selected commands load without collisions and excluded modules stay inactive", async () => {
  const { commands, lookup } = await loadCommands(path.resolve("commands"));
  assert.ok(commands.length > 0);

  for (const name of [
    "menu", "help", "ping", "alive", "owner", "support", "time", "date",
    "version", "jid", "whoami", "calc", "react", "poll", "coinflip", "dice",
    "8ball", "choose", "trivia", "triviaarena", "riddle", "activity", "vv", "vv2",
    "play", "song", "ytaudio", "ytvideo",
    "mode", "setprefix", "setname", "setbio", "upload", "claude", "deepai", "chatgpt", "gemini", "buildapp", "wormgpt", "moviebox", "txt2video", "fetch", "clideo", "gemtts", "woman1", "woman2", "woman3", "man1", "man2", "man3", "captts"
  ]) {
    assert.ok(lookup.has(name), "missing retained command " + name);
  }

  assert.equal(lookup.has("video"), false, "old !video command should be renamed to !ytvideo");
  assert.equal(lookup.get("song").name, "song");
  assert.equal(lookup.get("play").name, "play");
  assert.equal(lookup.get("ytvideo").name, "ytvideo");

  for (const name of [
    "ai", "ask", "gpt", "mathgpt", "deepseek", "translate", "summarize",
    "fable5", "qwen", "deepseek2", "qwenweb", "study", "code", "ytbrief", "ytsummary",
    "claudeomega", "onlycloud", "pollination", "tts5",
    "soundsticker", "soundaudio",
    "anime", "animemenu", "manga", "character", "randomanime",
    "angry", "baka", "blowkiss", "cuddle", "dance", "hug", "kiss",
    "pokemon"
  ]) {
    assert.equal(lookup.has(name), false, "excluded command was registered: " + name);
  }
});

test("menu contains each configured section in order and omits command descriptions", async () => {
  const { commands } = await loadCommands(path.resolve("commands"));
  const menu = buildMenu({ commands, config, theme });
  const positions = theme.sections.map(section => menu.indexOf(section.title));

  assert.ok(theme.sections.length > 0);
  assert.ok(positions.every(position => position >= 0));
  assert.ok(positions.every((position, index) =>
    index === 0 || positions[index - 1] < position
  ));
  assert.ok(menu.includes(config.prefix + "menu"));
  const disappearingSectionStart = menu.indexOf("👻 ⏳ DISAPPEARING MESSAGES");
  const generalSectionStart = menu.indexOf("🎄 🏠 GENERAL");
  const disappearingSection = menu.slice(disappearingSectionStart, generalSectionStart);
  for (const name of ["disappear", "disappearchat", "disappearmedia"]) {
    assert.ok(disappearingSection.includes(config.prefix + name), "Disappearing Messages section is missing !" + name);
  }
  assert.equal(menu.slice(generalSectionStart, menu.indexOf("╭━━〔", generalSectionStart + 1)).includes(config.prefix + "disappear"), false);
  assert.ok(menu.includes(config.prefix + "mode"));
  assert.ok(menu.includes(config.prefix + "react"));
  const reactCommand = commands.find(command => command.name === "react");
  assert.equal(reactCommand.description, "React to a WhatsApp Channel message");
  assert.equal(reactCommand.category, "Channel Tools");
  const channelSection = menu.slice(menu.indexOf("📡 CHANNEL TOOLS"), menu.indexOf("🎮 FUN GAMES"));
  assert.ok(channelSection.includes(config.prefix + "react"));
  const mediaSection = menu.slice(menu.indexOf("🛠 MEDIA TOOLS"), menu.indexOf("🔒 CHAT PRIVACY"));
  for (const name of ["soundsticker", "soundaudio"]) {
    assert.equal(commands.some(command => command.name === name), false,
      "removed sound-sticker command should not be registered: !" + name);
    assert.equal(menu.includes(config.prefix + name), false,
      "removed sound-sticker command should not appear in menu: !" + name);
  }
  const funSection = menu.slice(menu.indexOf("🎮 FUN GAMES"), menu.indexOf("🖼 CANVAS TOOLS"));
  assert.equal(funSection.includes(config.prefix + "react"), false);
  assert.ok(menu.includes(config.prefix + "fetch"));
  assert.ok(menu.includes(config.prefix + "txt2video"));
  for (const name of ["song", "play", "ytaudio", "ytvideo", "setname", "setbio"]) {
    assert.ok(menu.includes(config.prefix + name), "menu is missing !" + name);
  }
  const ownerSectionStart = menu.indexOf("👑 OWNER TOOLS");
  const nextSectionStart = menu.indexOf("╭━━〔", ownerSectionStart + 1);
  const ownerSection = menu.slice(ownerSectionStart, nextSectionStart < 0 ? undefined : nextSectionStart);
  for (const name of ["setprefix", "mode", "setname", "setbio"]) {
    assert.ok(ownerSection.includes(config.prefix + name), "Owner Tools section is missing !" + name);
  }
  for (const command of commands.filter(item => !item.hidden && !/\s/.test(item.name))) {
    assert.ok(menu.includes("┃ ◈ " + config.prefix + command.name),
      "menu is missing registered top-level command !" + command.name);
  }
  for (const command of commands.filter(item => !item.hidden && /\s/.test(item.name))) {
    assert.equal(menu.includes("┃ ◈ " + config.prefix + command.name), false,
      "subcommand should remain under its parent: " + command.name);
  }
  assert.equal(menu.includes(config.prefix + "video"), false, "old !video entry must not appear");
  assert.equal(menu.includes("AI & CHAT"), false);
  assert.equal(menu.includes("AI MEDIA"), false);
  assert.equal(menu.includes(" — Show"), false);
  assert.equal(menu.includes(" — Change"), false);
  assert.ok(menu.includes("𝕿𝖔𝖑𝖚𝖜𝖆𝖑𝖆𝖘𝖊♚"));
  assert.equal(menu.includes("⚕"), false);
  assert.ok(menu.split("\n").length > 10);
  assert.equal(menu.includes("\\n"), false);
});

test("configuration uses Toluwalase Studios branding", () => {
  assert.equal(config.name, "Toluwalase XMD");
  assert.equal(config.ownerName, "Toluwalase Studios");
  assert.ok(Array.isArray(config.ownerNumbers));
  assert.equal(config.channel.name, "TOLUWALASE STUDIOS");
  assert.equal(typeof config.imageUrl, "string");
  assert.equal(typeof config.botUrl, "string");
});

test("menu command sends a text menu", async () => {
  const { commands } = await loadCommands(path.resolve("commands"));
  const menuCommand = commands.find(command => command.name === "menu");
  const sent = [];
  const ctx = {
    config,
    theme,
    commands,
    send: async payload => sent.push({ type: "media", payload }),
    reply: async payload => sent.push({ type: "text", payload })
  };

  await menuCommand.run(ctx);
  const textMessage = sent.find(item => item.type === "text");
  assert.ok(textMessage);
  for (const section of theme.sections) {
    assert.ok(textMessage.payload.includes(section.title));
  }
});


test("full menu retains its original decorated multi-section layout", async () => {
  const { commands } = await loadCommands(path.resolve("commands"));
  const menu = buildMenu({ commands, config, theme });
  assert.ok(menu.length > 1024, "full menu should not be compacted to fit an image caption");
  assert.ok(menu.includes("╭━━〔"));
  assert.ok(menu.includes("┃ ◈ " + config.prefix + "menu"));
  for (const section of theme.sections) assert.ok(menu.includes(section.title));
  assert.ok(menu.includes(theme.footer));
  assert.ok(menu.split("\n").length > 30);
});

test("menu artwork preview and full decorated menu are sent in one text message", async () => {
  const { commands } = await loadCommands(path.resolve("commands"));
  const menuCommand = commands.find(command => command.name === "menu");
  const sent = [];
  const ctx = {
    config: { ...config, imageUrl: "https://example.com/bot-menu.jpg", botUrl: "https://example.com" },
    theme,
    commands,
    send: async payload => sent.push({ type: "send", payload }),
    reply: async payload => sent.push({ type: "reply", payload })
  };

  await menuCommand.run(ctx);
  assert.equal(sent.length, 1, "menu must be delivered in exactly one WhatsApp message");
  assert.equal(sent[0].type, "send");
  assert.equal(sent[0].payload.text, buildMenu({ commands, config: ctx.config, theme }));
  const preview = sent[0].payload.contextInfo.externalAdReply;
  assert.equal(preview.thumbnailUrl, ctx.config.imageUrl);
  assert.equal(preview.sourceUrl, ctx.config.botUrl);
  assert.equal(preview.renderLargerThumbnail, true);
  for (const section of theme.sections) assert.ok(sent[0].payload.text.includes(section.title));
});
