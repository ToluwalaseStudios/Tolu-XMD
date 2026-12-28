import fs from "node:fs/promises";
import path from "node:path";
import { normalizeJid } from "./message-utils.js";

const MAX_DURATION_SECONDS = 365 * 24 * 60 * 60;
const FILE_NAME = "disappearing-timers.json";

let cachedSettings;
let writeQueue = Promise.resolve();

function settingsFilePath() {
  const directory = process.env.TOLUWALASE_DATA_DIR ||
    process.env.FEI_DATA_DIR ||
    "./data";
  return path.resolve(directory, FILE_NAME);
}

async function readSettings() {
  if (cachedSettings) return cachedSettings;

  const file = settingsFilePath();
  try {
    const raw = await fs.readFile(file, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Disappearing timer settings must be a JSON object.");
    }

    const clean = {};
    for (const [jid, value] of Object.entries(parsed)) {
      const duration = Number(value);
      if (jid.includes("@") && Number.isSafeInteger(duration) &&
          duration > 0 && duration <= MAX_DURATION_SECONDS) {
        clean[normalizeJid(jid)] = duration;
      }
    }
    cachedSettings = clean;
  } catch (error) {
    if (error?.code === "ENOENT") {
      cachedSettings = {};
    } else {
      throw new Error("Could not read disappearing timer settings: " + (error?.message || error));
    }
  }

  return cachedSettings;
}

export async function getDisappearingChatTimer(jid) {
  const key = normalizeJid(String(jid || ""));
  if (!key) return 0;
  const settings = await readSettings();
  return Number(settings[key] || 0);
}

export async function setDisappearingChatTimer(jid, seconds) {
  const key = normalizeJid(String(jid || ""));
  if (!key) throw new TypeError("A valid WhatsApp chat JID is required.");

  const duration = Number(seconds);
  if (!Number.isSafeInteger(duration) || duration < 0 || duration > MAX_DURATION_SECONDS) {
    throw new RangeError("Timer must be 0 (off) or a whole number up to 365 days.");
  }

  const operation = writeQueue.then(async () => {
    const current = await readSettings();
    const next = { ...current };
    if (duration === 0) delete next[key];
    else next[key] = duration;

    const file = settingsFilePath();
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temporaryFile = file + "." + process.pid + ".tmp";
    await fs.writeFile(temporaryFile, JSON.stringify(next, null, 2) + "\n", {
      encoding: "utf8",
      mode: 0o600
    });
    await fs.rename(temporaryFile, file);
    cachedSettings = next;
    return duration;
  });

  writeQueue = operation.catch(() => {});
  return operation;
}

/**
 * Attach a per-message expiry option to ordinary outgoing bot messages.
 * Baileys converts this option into contextInfo.expiration on the message.
 */
export function createEphemeralSendMessage(
  sendMessage,
  getTimer = getDisappearingChatTimer,
  logger = null
) {
  if (typeof sendMessage !== "function" || typeof getTimer !== "function") {
    throw new TypeError("A sendMessage function and timer lookup function are required.");
  }

  return async function sendMessageWithCustomExpiry(jid, content, options = {}) {
    const optionObject = options && typeof options === "object" ? options : {};
    const skippedContent =
      !content || typeof content !== "object" || Buffer.isBuffer(content) ||
      Object.prototype.hasOwnProperty.call(content, "delete") ||
      Object.prototype.hasOwnProperty.call(content, "edit") ||
      Object.prototype.hasOwnProperty.call(content, "react") ||
      Object.prototype.hasOwnProperty.call(content, "keep") ||
      Object.prototype.hasOwnProperty.call(content, "unkeep") ||
      Object.prototype.hasOwnProperty.call(content, "disappearingMessagesInChat") ||
      Object.prototype.hasOwnProperty.call(content, "protocolMessage");

    if (skippedContent || Object.prototype.hasOwnProperty.call(optionObject, "ephemeralExpiration")) {
      return sendMessage(jid, content, options);
    }

    let seconds;
    try {
      seconds = await getTimer(jid);
    } catch (error) {
      logger?.warn?.({ err: error, jid }, "Could not load custom disappearing-message timer; sending normally");
      return sendMessage(jid, content, options);
    }

    if (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > MAX_DURATION_SECONDS) {
      return sendMessage(jid, content, options);
    }

    return sendMessage(jid, content, {
      ...optionObject,
      ephemeralExpiration: seconds
    });
  };
}
