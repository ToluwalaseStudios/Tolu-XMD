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

function channelMessageUrl(value) {
  const parsed = new URL(value);
  if (parsed.protocol !== "https:" ||
      !["whatsapp.com", "www.whatsapp.com"].includes(parsed.hostname.toLowerCase()) ||
      !/^\/channel\/[^/]+\/[^/]+\/?$/.test(parsed.pathname) ||
      parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw new Error("Invalid WhatsApp Channel message link.");
  }
  return parsed.toString();
}

function apiState(payload) {
  const data = payload?.data || {};
  return String(data.status || payload?.status || data.state || payload?.state || "").trim().toLowerCase();
}

function isStillProcessing(payload) {
  return /accepted|queued|pending|processing|in[_ -]?progress|submitted|started/.test(apiState(payload));
}

export async function runReact(ctx) {
  const prefix = ctx.config.prefix;
  const usage = "Usage: " + prefix + "react <whatsapp_channel_message_url> <emoji> [emoji ...]";
  const parts = String(ctx.args || "").trim().split(/\s+/).filter(Boolean);
  const urlValue = parts.shift() || "";
  const emojis = parts;
  let messageUrl;
  try { messageUrl = channelMessageUrl(urlValue); }
  catch {
    await ctx.reply(usage);
    return { ok: false, reason: "invalid_url" };
  }
  if (!emojis.length || emojis.length > 5 || emojis.some(emoji => emoji.includes(",") || /\s/.test(emoji))) {
    await ctx.reply(usage + "\nProvide 1–5 emoji tokens.");
    return { ok: false, reason: "invalid_emojis" };
  }

  const requestUrl = new URL(API + "/Fun/Rch");
  requestUrl.searchParams.set("action", "react");
  requestUrl.searchParams.set("url", messageUrl);
  requestUrl.searchParams.set("emoji", emojis.join(","));
  requestUrl.searchParams.set("version", "v1");
  try {
    const response = await fetch(requestUrl, {
      method: "GET", headers: { accept: "application/json" }, signal: AbortSignal.timeout(60000)
    });
    const responseText = await response.text();
    let payload;
    try { payload = JSON.parse(responseText); }
    catch (error) {
      ctx.logger?.error?.({ err: error, status: response.status, response: responseText },
        "OmegaTech channel-reaction endpoint returned invalid JSON");
      await ctx.reply("⚠️ OmegaTech returned an unreadable response. Reaction completion was not confirmed.");
      return { ok: false, reason: "invalid_response" };
    }
    if (!response.ok || payload?.success !== true || payload?.data?.success === false) {
      ctx.logger?.error?.({ status: response.status, response: payload, emojis }, "OmegaTech channel-reaction request failed");
      await ctx.reply(String(payload?.message || payload?.error || "OmegaTech did not complete the reaction request.").slice(0, 250));
      return { ok: false, reason: "api_failed" };
    }
    if (isStillProcessing(payload)) {
      const status = String(payload?.data?.status || payload?.status || "processing");
      ctx.logger?.info?.({ status: response.status, response: payload, emojis }, "OmegaTech accepted reactions but has not confirmed completion");
      await ctx.reply("⏳ Reaction request is still " + status + ". OmegaTech has not confirmed completion yet, so I won't mark it as done.");
      return { ok: true, completed: false, pending: true, requestedEmojis: emojis };
    }
    const data = payload?.data || {};
    const count = Number(data.reacted ?? data.sent ?? data.successCount ?? payload?.reacted);
    const countLine = Number.isFinite(count) && count >= 0 ? "\n📊 Reactions reported: " + count : "";
    ctx.logger?.info?.({ status: response.status, response: payload, requestedEmojis: emojis }, "OmegaTech channel reaction request completed");
    await ctx.reply("✅ REACTION COMPLETED\n🎯 Emoji(s): " + emojis.join(" ") + countLine +
      "\n📌 OmegaTech returned a successful final response.");
    return { ok: true, completed: true, requestedEmojis: emojis, response: payload };
  } catch (error) {
    const cause = error?.cause || error;
    const code = String(cause?.code || error?.code || "");
    const host = String(cause?.hostname || error?.hostname || "");
    ctx.logger?.error?.({ err: error, code, hostname: host, emojis }, "OmegaTech channel-reaction request errored");
    if (code === "ENOTFOUND" && host) {
      await ctx.reply("⚠️ DNS lookup failed for " + host + ". The bot could not resolve the API host; this is a network/DNS failure, not an emoji-format error.");
    } else {
      await ctx.reply("⚠️ Could not connect to OmegaTech (" + (code || "network error") + "). Reaction completion was not confirmed.");
    }
    return { ok: false, reason: "network_error", code, hostname: host };
  }
}

export async function runPollVote(ctx) {
  const prefix = ctx.config.prefix;
  const usage = "Usage: " + prefix + "pollvote <WhatsApp channel poll link> <option number>\n" +
    "Example: " + prefix + "pollvote https://whatsapp.com/channel/CHANNEL_ID/POST_ID 1";
  const raw = String(ctx.args || "").trim();
  const match = raw.match(/^(https:\/\/\S+)\s+(\d+)$/i);
  const urlValue = match?.[1] || "";
  const option = String(match?.[2] || "").trim();
  let pollUrl;
  try { pollUrl = channelMessageUrl(urlValue); }
  catch {
    await ctx.reply(usage);
    return { ok: false, reason: "invalid_url" };
  }
  if (!option || !/^\d{1,2}$/.test(option)) {
    await ctx.reply(usage + "\nEnter the poll option number exactly as OmegaTech expects (for example, 1).");
    return { ok: false, reason: "invalid_option" };
  }

  const requestUrl = new URL(API + "/Fun/Rch");
  requestUrl.searchParams.set("action", "vote");
  requestUrl.searchParams.set("url", pollUrl);
  requestUrl.searchParams.set("option", option);
  requestUrl.searchParams.set("version", "v1");
  try {
    const response = await fetch(requestUrl, {
      method: "GET", headers: { accept: "application/json" }, signal: AbortSignal.timeout(60000)
    });
    const responseText = await response.text();
    let payload;
    try { payload = JSON.parse(responseText); }
    catch (error) {
      ctx.logger?.error?.({ err: error, status: response.status, response: responseText }, "OmegaTech channel-poll endpoint returned invalid JSON");
      await ctx.reply("⚠️ OmegaTech returned an unreadable response. Poll-vote completion was not confirmed.");
      return { ok: false, reason: "invalid_response" };
    }
    if (!response.ok || payload?.success !== true || payload?.data?.success === false) {
      ctx.logger?.error?.({ status: response.status, response: payload, option }, "OmegaTech channel-poll request failed");
      await ctx.reply(String(payload?.message || payload?.error || "OmegaTech did not accept the poll-vote request.").slice(0, 250));
      return { ok: false, reason: "api_failed" };
    }
    if (isStillProcessing(payload)) {
      const status = String(payload?.data?.status || payload?.status || "processing");
      ctx.logger?.info?.({ status: response.status, response: payload, option }, "OmegaTech accepted poll vote but has not confirmed completion");
      await ctx.reply("⏳ Poll vote is " + status + ". OmegaTech has accepted/queued the request, but has not confirmed that the vote appeared.");
      return { ok: true, completed: false, pending: true, option };
    }
    const state = apiState(payload);
    if (!/^(completed|complete|success|successful|delivered)$/.test(state)) {
      ctx.logger?.warn?.({ status: response.status, response: payload, option }, "OmegaTech poll-vote outcome is not conclusive");
      await ctx.reply("⚠️ OmegaTech responded, but its result does not confirm that the vote was completed.");
      return { ok: true, completed: false, pending: true, option };
    }
    ctx.logger?.info?.({ status: response.status, response: payload, option }, "OmegaTech channel poll vote completed");
    await ctx.reply("✅ POLL VOTE COMPLETED\n🗳 Selected option number: " + option +
      "\n📌 OmegaTech returned a final completion status.");
    return { ok: true, completed: true, option, response: payload };
  } catch (error) {
    const cause = error?.cause || error;
    const code = String(cause?.code || error?.code || "");
    const host = String(cause?.hostname || error?.hostname || "");
    ctx.logger?.error?.({ err: error, code, hostname: host, option }, "OmegaTech poll-vote network request failed");
    if (code === "ENOTFOUND" && host) {
      await ctx.reply("⚠️ DNS lookup failed for " + host + ". The bot could not resolve the API host; this is a network/DNS failure, not a poll-option error.");
    } else {
      await ctx.reply("⚠️ Could not connect to OmegaTech (" + (code || "network error") + "). Poll-vote completion was not confirmed.");
    }
    return { ok: false, reason: "network_error", code, hostname: host };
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
