import os from "node:os";
import path from "node:path";
import { statfs } from "node:fs/promises";

function formatBytes(value) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let amount = Number(value) || 0;
  let index = 0;
  while (amount >= 1024 && index < units.length - 1) {
    amount /= 1024;
    index += 1;
  }
  return amount.toFixed(2) + " " + units[index];
}

async function inspect(label, target) {
  try {
    const fs = await statfs(target);
    const blockSize = Number(fs.bsize);
    const totalBytes = Number(fs.blocks) * blockSize;
    const freeBytes = Number(fs.bavail) * blockSize;
    const totalInodes = Number(fs.files);
    const freeInodes = Number(fs.ffree);
    const usedInodes = Math.max(0, totalInodes - freeInodes);
    const inodePercent = totalInodes > 0 ? (usedInodes / totalInodes) * 100 : 0;

    console.log(
      "[storage] " + label + " (" + target + ")" +
      " | free=" + formatBytes(freeBytes) +
      " / total=" + formatBytes(totalBytes) +
      " | free inodes=" + freeInodes.toLocaleString() +
      " / total=" + totalInodes.toLocaleString() +
      " (" + inodePercent.toFixed(1) + "% used)"
    );
  } catch (error) {
    console.log("[storage] " + label + " (" + target + ") | unavailable: " + (error?.message || error));
  }
}

console.log("[storage] Toluwalase XMD pre-install filesystem check");
console.log("[storage] working directory=" + process.cwd());
console.log("[storage] HOME=" + (process.env.HOME || "(not set)"));
console.log("[storage] Node=" + process.version);

const home = process.env.HOME || process.cwd();
const targets = [
  ["project", process.cwd()],
  ["home", home],
  ["temporary directory", os.tmpdir()],
  ["node_modules", path.join(process.cwd(), "node_modules")]
];
const seen = new Set();

for (const [label, target] of targets) {
  const key = path.resolve(target);
  if (seen.has(key)) continue;
  seen.add(key);
  await inspect(label, target);
}
