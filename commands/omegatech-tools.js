import { Buffer } from "node:buffer";
import { downloadMediaMessage } from "@whiskeysockets/baileys";
import { getContextInfo, unwrapMessage } from "../lib/message-utils.js";
import { unicodeBox, withPoweredFooter, safeFileName } from "../lib/api-client.js";

const API = "https://api.omegatech.app/api";

function mediaNode(message) {
  const body = unwrapMessage(message?.message || message);
  for (const key of ["imageMessage", "videoMessage", "audioMessage", "documentMessage", "stickerMessage"]) {
    if (body?.[key]) return { key, value: body[key] };
  }
  return null;
}

async function runPone(ctx) {
  let target = ctx.msg;
  const info = getContextInfo(ctx.msg?.message);
  if (info?.stanzaId) {
    target = ctx.getMessageByKey({ remoteJid: ctx.jid, id: info.stanzaId });
    if (!target) throw new Error("I couldn't find the replied-to media. Reply to the file again and retry.");
  }
  const media = mediaNode(target);
  if (!media) throw new Error("Attach a file to this command or reply to an image, video, audio or document with !upload.");
  let bytes;
  try {
    bytes = await downloadMediaMessage(target, "buffer", {}, {
      reuploadRequest: ctx.sock.updateMediaMessage
    });
  } catch {
    throw new Error("WhatsApp could not retrieve that attachment. Try sending it again.");
  }
  const buffer = Buffer.from(bytes);
  if (!buffer.length) throw new Error("The attachment is empty.");
  if (buffer.length > 45 * 1024 * 1024) throw new Error("File uploader is limited to 45 MB per file.");
  const node = media.value || {};
  const mime = String(node.mimetype || "application/octet-stream");
  const original = String(node.fileName || node.file_name || (media.key + "-" + Date.now()));
  const filename = safeFileName(original, "toluwalase-upload");
  const form = new FormData();
  form.append("action", "upload");
  form.append("file", new Blob([buffer], { type: mime }), filename);
  let response;
  try {
    response = await fetch(API + "/tools/Pone-uploader", {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(120000)
    });
  } catch {
    throw new Error("Could not reach File uploader. Try again later.");
  }
  let payload;
  try { payload = await response.json(); }
  catch { throw new Error("File uploader returned an unreadable response."); }
  if (!response.ok || payload?.success === false || payload?.statusCode >= 400) {
    throw new Error(String(payload?.message || payload?.error || "Pone upload failed.").slice(0, 200));
  }
  const data = payload?.data || payload?.result || payload;
  const file = Array.isArray(data?.files) ? data.files[0] : data?.file || data;
  const url = String(file?.url || file?.downloadUrl || file?.link || "").trim();
  if (!/^https:\/\//i.test(url)) throw new Error("Pone did not return a valid public file URL.");
  const deleteUrl = String(file?.deleteUrl || file?.delete_url || "").trim();
  const lines = ["📄 File: " + filename, "🔗 URL: " + url];
  if (deleteUrl.startsWith("https://")) lines.push("🗑 Delete link (keep private): " + deleteUrl);
  await ctx.reply(withPoweredFooter(unicodeBox("☁️ FILE UPLOADER", lines.join("\n"), { footer: false }), 2500));
}

export async function runReact(ctx) {
  const prefix = ctx.config.prefix;
  const usage = "Usage: " + prefix + "react <whatsapp_channel_message_url> <emoji> [emoji ...]";
  const parts = String(ctx.args || "").trim().split(/\s+/).filter(Boolean);
  const urlValue = parts.shift() || "";
  const firstArg = parts.shift() || "";
  const remaining = parts;

  let messageUrl;
  try {
    const parsed = new URL(urlValue);
    if (parsed.protocol !== "https:" ||
        !["whatsapp.com", "www.whatsapp.com"].includes(parsed.hostname.toLowerCase()) ||
        !/^\/channel\/[^/]+\/[^/]+\/?$/.test(parsed.pathname) ||
        parsed.search || parsed.hash || parsed.username || parsed.password) {
      await ctx.reply(usage);
      return { ok: false, reason: "invalid_url" };
    }
    messageUrl = parsed.toString();
  } catch {
    await ctx.reply(usage);
    return { ok: false, reason: "invalid_url" };
  }

  // The documented OmegaTech reaction endpoints do not expose a quantity
  // parameter. Reject numeric/default/all modes instead of silently ignoring
  // the requested quantity or claiming that it was honoured.
  const mode = firstArg.toLowerCase();
  if (/^\d+$/.test(firstArg) || mode === "default" || mode === "all") {
    await ctx.reply(
      "⚠️ Reaction not sent. OmegaTech's documented reaction endpoints do not support an exact quantity or a default/all quantity setting. " +
      "I won't send an uncontrolled batch or pretend the requested count was applied. " +
      "Use: " + usage
    );
    return { ok: false, reason: "quantity_not_supported" };
  }

  const emojis = [firstArg, ...remaining].filter(Boolean);
  if (!emojis.length || emojis.length > 5 || emojis.some(emoji => emoji.includes(",") || /\s/.test(emoji))) {
    await ctx.reply(usage + "\nProvide 1–5 emoji tokens.");
    return { ok: false, reason: "invalid_emojis" };
  }

  // Keep the known OmegaTech channel-reaction route. Its documented
  // parameter is singular "emoji" (comma-separated values are accepted).
  // Quantity modes remain rejected because this API does not document a
  // reliable exact-count control.
  const requestUrl = new URL(API + "/Fun/Rch");
  requestUrl.searchParams.set("action", "react");
  requestUrl.searchParams.set("url", messageUrl);
  requestUrl.searchParams.set("emoji", emojis.join(","));

  try {
    const response = await fetch(requestUrl, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(30000)
    });
    const responseText = await response.text();
    let payload;
    try {
      payload = JSON.parse(responseText);
    } catch (error) {
      ctx.logger?.error?.({ err: error, status: response.status, response: responseText, emojis },
        "OmegaTech reaction endpoint returned invalid JSON");
      await ctx.reply("⚠️ OmegaTech returned an unreadable response. No successful delivery can be confirmed.");
      return { ok: false, reason: "invalid_response" };
    }

    const accepted = response.ok && payload?.success === true;
    if (!accepted) {
      ctx.logger?.error?.({ status: response.status, response: payload, emojis },
        "OmegaTech reaction request failed");
      await ctx.reply(String(payload?.message || payload?.error ||
        "OmegaTech did not accept the reaction request.").slice(0, 250));
      return { ok: false, reason: "api_failed" };
    }

    ctx.logger?.info?.({ status: response.status, response: payload, requestedEmojis: emojis },
      "OmegaTech accepted selected channel reaction request");
    await ctx.reply(
      "📨 OmegaTech accepted the reaction request for: " + emojis.join(" ") +
      ". The API does not provide a verified exact reaction count, so I cannot confirm quantity or final WhatsApp delivery."
    );
    return { ok: true, requestedEmojis: emojis, deliveryVerified: false, countVerified: false };
  } catch (error) {
    ctx.logger?.error?.({ err: error, emojis }, "OmegaTech reaction request errored");
    await ctx.reply("Could not reach OmegaTech. No reaction delivery was confirmed.");
    return { ok: false, reason: "network_error" };
  }
}


export async function runPollVote(ctx) {
  const prefix = ctx.config.prefix;
  const usage = "Usage: " + prefix + "pollvote <WhatsApp channel poll link> <option number>\\nExample: " +
    prefix + "pollvote https://whatsapp.com/channel/CHANNEL_ID/POST_ID 1";
  const parts = String(ctx.args || "").trim().split(/\\s+/).filter(Boolean);
  const urlValue = parts.shift() || "";
  const optionValue = parts.shift() || "";

  let pollUrl;
  try {
    const parsed = new URL(urlValue);
    if (parsed.protocol !== "https:" ||
        !["whatsapp.com", "www.whatsapp.com"].includes(parsed.hostname.toLowerCase()) ||
        !/^\\/channel\\/[^/]+\\/[^/]+\\/?$/.test(parsed.pathname) ||
        parsed.search || parsed.hash || parsed.username || parsed.password) {
      await ctx.reply(usage);
      return { ok: false, reason: "invalid_url" };
    }
    pollUrl = parsed.toString();
  } catch {
    await ctx.reply(usage);
    return { ok: false, reason: "invalid_url" };
  }

  // OmegaTech's supplied vote endpoint accepts one option index. It does not
  // document a vote-count parameter, so this command submits one vote request.
  if (!/^\\d{1,2}$/.test(optionValue) || Number(optionValue) < 1 || Number(optionValue) > 12 || parts.length) {
    await ctx.reply(usage + "\\nChoose the poll option by its displayed number (1–12).");
    return { ok: false, reason: "invalid_option" };
  }

  const requestUrl = new URL(API + "/Fun/Rch");
  requestUrl.searchParams.set("action", "vote");
  requestUrl.searchParams.set("url", pollUrl);
  requestUrl.searchParams.set("version", "v1");
  requestUrl.searchParams.set("option", String(Number(optionValue)));

  try {
    const response = await fetch(requestUrl, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(30000)
    });
    const responseText = await response.text();
    let payload;
    try {
      payload = JSON.parse(responseText);
    } catch (error) {
      ctx.logger?.error?.({ err: error, status: response.status }, "OmegaTech poll-vote endpoint returned invalid JSON");
      await ctx.reply("⚠️ OmegaTech returned an unreadable response. The vote was not confirmed.");
      return { ok: false, reason: "invalid_response" };
    }

    if (!response.ok || payload?.success !== true || payload?.data?.success === false) {
      ctx.logger?.error?.({ status: response.status, response: payload }, "OmegaTech poll-vote request failed");
      await ctx.reply(String(payload?.message || payload?.error || "OmegaTech did not accept the poll-vote request.").slice(0, 250));
      return { ok: false, reason: "api_failed" };
    }

    const data = payload?.data || {};
    const workers = data.workers || {};
    const status = String(data.status || "Accepted");
    const lines = [
      "📊 Poll vote request accepted by OmegaTech.",
      "🗳 Selected option: " + Number(optionValue),
      "📌 API status: " + status
    ];
    if (Number.isFinite(Number(workers.total))) {
      lines.push("⚙️ Workers: " + Number(workers.success || 0) + " successful, " +
        Number(workers.queued || 0) + " queued, " + Number(workers.failed || 0) + " failed");
    }
    lines.push("Note: API acceptance/queueing does not guarantee that WhatsApp recorded the vote.");
    await ctx.reply(withPoweredFooter(unicodeBox("📡 CHANNEL POLL VOTE", lines.join("\\n"), { footer: false }), 2500));
    ctx.logger?.info?.({ status: response.status, option: Number(optionValue), workers }, "OmegaTech accepted channel poll-vote request");
    return { ok: true, option: Number(optionValue), apiStatus: status, deliveryVerified: false };
  } catch (error) {
    ctx.logger?.error?.({ err: error, option: Number(optionValue) }, "OmegaTech poll-vote request errored");
    await ctx.reply("Could not reach OmegaTech. No poll vote was confirmed.");
    return { ok: false, reason: "network_error" };
  }
}

export default [
  {
    name: "pollvote",
    aliases: ["channelvote"],
    category: "Channel Tools",
    description: "Submit a vote for an option in a WhatsApp Channel poll",
    run: runPollVote
  },
  {
    name: "react",
    aliases: [],
    category: "Channel Tools",
    description: "React to a WhatsApp Channel message",
    run: runReact
  },
  {
    name: "upload",
    aliases: ["uploadfile"],
    category: "Downloads",
    description: "Upload an attached or replied-to file to Pone and return its public link.",
    run: runPone
  }
];
