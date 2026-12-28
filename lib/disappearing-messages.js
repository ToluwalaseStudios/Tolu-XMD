const MAX_TRACKED_MESSAGES = 1000;

function targetId(key) {
  return key?.remoteJid && key?.id ? String(key.remoteJid) + ":" + String(key.id) : "";
}

export function createDisappearingMessageManager({ maxTracked = MAX_TRACKED_MESSAGES } = {}) {
  const pending = new Map();

  function forget(id) {
    const entry = pending.get(id);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    pending.delete(id);
  }

  async function deleteTracked(id, sock, logger) {
    const entry = pending.get(id);
    if (!entry) return false;
    forget(id);
    try {
      await sock.sendMessage(entry.jid, { delete: entry.messageKey });
      logger?.debug?.({ messageId: entry.messageKey.id, chat: entry.jid }, "Tracked disappearing message deleted");
      return true;
    } catch (error) {
      logger?.warn?.({ err: error, messageId: entry.messageKey.id, chat: entry.jid }, "Tracked disappearing message deletion failed");
      return false;
    }
  }

  function register({ jid, messageKey, trigger, timeoutMs = null, sock, logger } = {}) {
    const id = targetId(messageKey);
    if (!id || messageKey.fromMe !== true || !jid || !["reaction", "timer"].includes(trigger)) {
      throw new TypeError("A valid outgoing WhatsApp message and deletion trigger are required.");
    }
    forget(id);
    const entry = { jid: String(jid), messageKey: { ...messageKey }, trigger, timer: null, logger };
    pending.set(id, entry);
    if (timeoutMs !== null && timeoutMs !== undefined) {
      const duration = Number(timeoutMs);
      if (!Number.isSafeInteger(duration) || duration < 1000 || duration > 30 * 86400000) {
        pending.delete(id);
        throw new RangeError("Disappearing-message timeout must be between 1 second and 30 days.");
      }
      entry.timer = setTimeout(() => {
        void deleteTracked(id, sock, logger);
      }, duration);
      entry.timer.unref?.();
    }
    while (pending.size > maxTracked) forget(pending.keys().next().value);
    return id;
  }

  async function handleReaction(update, sock) {
    const reactionKey = update?.reaction?.key;
    if (reactionKey?.fromMe !== true) return false;
    const id = targetId(update?.key);
    if (!id) return false;
    const entry = pending.get(id);
    if (!entry || entry.trigger !== "reaction") return false;
    return deleteTracked(id, sock, entry.logger);
  }

  function clear() {
    for (const id of pending.keys()) forget(id);
  }

  return { register, handleReaction, clear, get size() { return pending.size; } };
}
