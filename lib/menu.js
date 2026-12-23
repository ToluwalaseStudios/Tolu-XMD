export function getSectionCommands(section, commands = []) {
  const visible = commands.filter(command => !command.hidden);

  if (Array.isArray(section.commandNames)) {
    return section.commandNames.flatMap(displayName => {
      const wanted = String(displayName).toLowerCase();
      const command = visible.find(item =>
        String(item.name).toLowerCase() === wanted ||
        (item.aliases || []).some(alias => String(alias).toLowerCase() === wanted)
      );
      return command ? [{ ...command, menuDisplayName: displayName }] : [];
    });
  }

  const categories = Array.isArray(section.categories) && section.categories.length
    ? section.categories
    : [section.key];
  return visible
    .filter(command => categories.includes(command.category))
    .map(command => ({ ...command, menuDisplayName: command.name }));
}

function commandRows(commands, prefix) {
  return commands.map(command => "┃ ◈ " + prefix + command.menuDisplayName);
}

export function buildMenu({ commands = [], config = {}, theme = {} } = {}) {
  const sections = Array.isArray(theme.sections) ? theme.sections : [];
  const prefix = String(config.prefix || "!");
  const safeName = String(theme.botTitle || config.name || "Toluwalase XMD")
    .replace(/[\r\n]/g, " ").slice(0, 60);
  const visibleCommands = commands.filter(command => !command.hidden);
  // Menu entries represent top-level commands. Multi-word command names are
  // subcommands and remain documented beneath their parent command.
  const topLevelCommands = visibleCommands.filter(command =>
    !/\s/.test(String(command.name || "").trim())
  );
  const commandCount = topLevelCommands.length;
  const assigned = new Set();

  const lines = [
    "╭━━〔 " + safeName + " 〕━━┈⊷",
    ...(theme.banner ? ["┃ " + String(theme.banner).replace(/[\\r\\n]/g, " ").slice(0, 100)] : []),
    "┃ ✦ Version: " + String(config.version || "1.0.0"),
    "┃ ✦ Prefix: " + prefix,
    "┃ ✦ Commands: " + commandCount,
    "┃"
  ];

  for (const section of sections) {
    const members = getSectionCommands(section, visibleCommands)
      .filter(command => !assigned.has(command.name));
    if (!members.length) continue;

    lines.push("╭━━〔 " + String(section.title || section.key).replace(/[\r\n]/g, " ") + " 〕━━┈⊷");
    lines.push(...commandRows(members, prefix));
    lines.push("╰━━━━━━━━━━━━━━┈⊷");
    lines.push("");

    for (const command of members) assigned.add(command.name);
  }

  // Never silently omit a registered standalone command just because the
  // hand-maintained theme list has not yet been updated.
  const unlisted = topLevelCommands.filter(command => !assigned.has(command.name));
  const byCategory = new Map();
  for (const command of unlisted) {
    const category = String(command.category || "Other").trim() || "Other";
    if (!byCategory.has(category)) byCategory.set(category, []);
    byCategory.get(category).push({ ...command, menuDisplayName: command.name });
  }

  for (const [category, members] of byCategory) {
    const title = category.toUpperCase() + " COMMANDS";
    lines.push("╭━━〔 " + title.replace(/[\r\n]/g, " ") + " 〕━━┈⊷");
    lines.push(...commandRows(members, prefix));
    lines.push("╰━━━━━━━━━━━━━━┈⊷");
    lines.push("");
  }

  lines.push(theme.footer || "⚡ POWERED BY TOLUWALASE STUDIOS");
  return lines.join("\n");
}
