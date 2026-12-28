import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const entryFile = require.resolve("@whiskeysockets/baileys");
const libraryDirectory = path.dirname(entryFile);
const packageDirectory = path.resolve(libraryDirectory, "..");

test("installed Baileys 7.3.1 handles live and offline top-level status stanzas", async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(packageDirectory, "package.json"), "utf8"));
  assert.equal(pkg.version, "7.3.1");

  const source = await fs.readFile(
    path.join(libraryDirectory, "Socket", "messages-recv.js"),
    "utf8"
  );

  assert.match(source, /const handleStatus = async \(node\) =>/);
  assert.match(source, /\[\s*['"]status['"]\s*,\s*handleStatus\s*\]/);
  assert.match(source, /ws\.on\(['"]CB:status['"]/);
  assert.match(source, /processNode\(['"]status['"]/);
});
