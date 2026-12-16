import { Buffer } from "node:buffer";
import { downloadMediaMessage } from "@whiskeysockets/baileys";
import { getContextInfo, unwrapMessage } from "../lib/message-utils.js";
import { unicodeBox, withPoweredFooter, safeFileName } from "../lib/api-client.js";

const API = "https://api.omegatech.app/api/tools/wa-tool";
const OMEGATECH_API_KEY = String(process.env.OMEGATECH_API_KEY || "").trim();

async function callOmegaTech(params) {
  const url = new URL(API);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && String(value).trim()) {
      url.searchParams.set(key, String(value));
    }
  }
  if (OMEGATECH_API_KEY) url.searchParams.set("apiKey", OMEGATECH_API_KEY);

  let response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(90000)
    });
  } catch (error) {
    throw new Error("Could not connect to OmegaTech API: " + String(error?.cause?.code || error?.message || "network error").slice(0, 120));
  }

  const raw = await response.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("OmegaTech returned a non-JSON response (HTTP " + response.status + ").");
  }

  const failed = !response.ok || data?.success === false || data?.ok === false ||
    data?.status === "error" || Boolean(data?.error);
  if (failed) {
    throw new Error(String(data?.message || data?.msg || data?.error || data?.data?.message || ("HTTP " + response.status)).slice(0, 220));
  }
  return data;
}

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
    response = await fetch("https://api.aldoxd.xyz/api/tools/Pone-uploader", {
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

function apiMessage(data, fallback) {
  return String(data?.message || data?.msg || data?.data?.message || fallback).slice(0, 220);
}

export async function runReact(ctx) {
  const usage = "Usage: " + ctx.config.prefix + "react <channel_message_link> <emoji> [emoji ...]";
  const parts = String(ctx.args || "").trim().split(/\s+/).filter(Boolean);
  const link = parts.shift() || "";
  const emojis = parts;
  let url;
  try { url = channelMessageUrl(link); }
  catch { await ctx.reply(usage); return { ok: false, reason: "invalid_url" }; }
  if (!emojis.length || emojis.length > 5) {
    await ctx.reply(usage);
    return { ok: false, reason: "invalid_emojis" };
  }

  try {
    const data = await callOmegaTech({ action: "react", url, emoji: emojis.join(",") });
    await ctx.reply("✅ REACTION REQUEST SENT\n" + emojis.join(" ") + "\n" + apiMessage(data, "OmegaTech accepted the request."));
    return { ok: true, response: data };
  } catch (error) {
    ctx.logger?.error?.({ err: error }, "OmegaTech reaction failed");
    await ctx.reply("⚠️ Reaction failed: " + String(error.message || error).slice(0, 220));
    return { ok: false, reason: "api_error" };
  }
}

export async function runPollVote(ctx) {
  const usage = "Usage: " + ctx.config.prefix + "pollvote <channel_poll_link> <exact_poll_option_text>";
  const input = String(ctx.args || "").trim();
  const match = input.match(/^(https:\/\/\S+)\s+(.+)$/i);
  let url;
  try { url = channelMessageUrl(match?.[1] || ""); }
  catch { await ctx.reply(usage); return { ok: false, reason: "invalid_url" }; }
  const option = String(match?.[2] || "").trim();
  if (!option || option.length > 200) {
    await ctx.reply(usage);
    return { ok: false, reason: "invalid_option" };
  }

  try {
    const data = await callOmegaTech({ action: "vote", url, option });
    await ctx.reply("✅ POLL VOTE REQUEST SENT\nSelected option: " + option + "\n" + apiMessage(data, "OmegaTech accepted the request."));
    return { ok: true, option, response: data };
  } catch (error) {
    ctx.logger?.error?.({ err: error }, "OmegaTech poll vote failed");
    await ctx.reply("⚠️ Poll vote failed: " + String(error.message || error).slice(0, 220));
    return { ok: false, reason: "api_error" };
  }
}

export default [
  {
    name: "pollvote",
    aliases: ["channelvote"],
    category: "Channel Tools",
    description: "Vote for an exact option in a WhatsApp Channel poll",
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
