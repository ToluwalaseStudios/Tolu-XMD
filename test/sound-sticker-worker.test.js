import test from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import { createHash } from "node:crypto";

test("video worker creates a playable-format two-pass Opus track linked to its animated sticker", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "tolu-sound-test-"));
  const videoPath = path.join(directory, "source.mp4");
  try {
    execFileSync(ffmpegPath, [
      "-y", "-hide_banner", "-loglevel", "error",
      "-f", "lavfi", "-i", "color=c=navy:s=320x240:d=2",
      "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=2",
      "-shortest", "-c:v", "mpeg4", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "96k", videoPath
    ], { timeout: 30_000, stdio: "ignore" });

    const result = await new Promise((resolve, reject) => {
      const worker = new Worker(new URL("../workers/sound-sticker-worker.js", import.meta.url), {
        workerData: { options: {
          filePath: videoPath,
          useVideoAudio: true,
          maxDurationSec: 2,
          packName: "𝕿𝖔𝖑𝖚𝖜𝖆𝖑𝖆𝖘𝖊",
          publisher: "Toluwalase Studios",
          fit: "cover"
        }}
      });
      let settled = false;
      worker.once("message", message => {
        settled = true;
        if (!message?.ok) reject(new Error(message?.error || "Sticker worker failed"));
        else resolve(message);
      });
      worker.once("error", reject);
      worker.once("exit", code => {
        if (!settled && code !== 0) reject(new Error("Sticker worker exited with code " + code));
        else if (!settled) reject(new Error("Sticker worker exited without a result"));
      });
    });

    const audio = Buffer.from(result.audioBuffer);
    const actualHash = createHash("sha256").update(audio).digest("base64");
    assert.equal(result.audioMimetype, "audio/ogg; codecs=opus");
    assert.equal(audio.subarray(0, 4).toString("ascii"), "OggS");
    assert.ok(audio.includes(Buffer.from("OpusHead")));
    assert.equal(result.soundSha256, actualHash);
    assert.equal(result.exifMeta["sound-sha256"], actualHash);
    assert.equal(result.exifMeta["sticker-pack-name"], "𝕿𝖔𝖑𝖚𝖜𝖆𝖑𝖆𝖘𝖊");
    assert.equal(result.exifMeta["sticker-pack-publisher"], "Toluwalase Studios");
    assert.equal(result.width, 512);
    assert.equal(result.height, 512);
    assert.equal(result.isAnimated, true);
    const workerSource = await (await import("node:fs/promises")).readFile(new URL("../workers/sound-sticker-worker.js", import.meta.url), "utf8");
    assert.match(workerSource, /transcodeToStickerWebp/);
    assert.match(workerSource, /hasAudio:\s*true/);
    assert.match(workerSource, /fit: options.fit === "cover" \? "cover" : "contain"/);
    assert.match(workerSource, /encodeWhatsAppOpus/);
    assert.ok(audio.length < 950_000);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
