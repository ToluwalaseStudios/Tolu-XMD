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

async function runReact(ctx) {
  const usage = "Usage: " + ctx.config.prefix + "react <whatsapp_channel_message_url> <emoji> [emoji ...] (OmegaTech supports up to 5 emojis per request)";
  const parts = String(ctx.args || "").trim().split(/\s+/).filter(Boolean);
  const urlValue = parts.shift() || "";

  let messageUrl;
  try {
    const parsed = new URL(urlValue);
    if (parsed.protocol !== "https:" ||
        !["whatsapp.com", "www.whatsapp.com"].includes(parsed.hostname.toLowerCase()) ||
        !/^\/channel\/[^/]+\/[^/]+\/?$/.test(parsed.pathname) ||
        parsed.search || parsed.hash || parsed.username || parsed.password) {
      await ctx.reply(usage);
      return;
    }
    messageUrl = parsed.toString();
  } catch {
    await ctx.reply(usage);
    return;
  }

  const emojis = parts;
  if (!emojis.length || emojis.length > 5 || emojis.some(emoji => emoji.includes(","))) {
    await ctx.reply(usage);
    return;
  }

  const requestUrl = new URL(API + "/Fun/Rch");
  requestUrl.searchParams.set("action", "react");
  requestUrl.searchParams.set("url", messageUrl);
  requestUrl.searchParams.set("emoji", emojis.join(","));

  try {
    const response = await fetch(requestUrl, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(20000)
    });
    const responseText = await response.text();
    let payload;
    try {
      payload = JSON.parse(responseText);
    } catch (error) {
      ctx.logger?.error?.({ err: error, status: response.status, response: responseText, emojis }, "OmegaTech channel reaction returned invalid JSON");
      await ctx.reply("OmegaTech returned an unreadable response. Please try again.");
      return;
    }

    const success = response.status === 200 &&
      payload?.success === true &&
      payload?.data?.delivered !== false;
    if (!success) {
      ctx.logger?.error?.({ status: response.status, response: payload, emojis }, "OmegaTech channel reaction failed");
      await ctx.reply(String(payload?.message || payload?.error || "Reaction failed. Check the channel URL and emojis, then try again.").slice(0, 250));
      return;
    }

    ctx.logger?.info?.({ status: response.status, response: payload, emojis }, "OmegaTech channel reactions delivered");
    await ctx.reply("Reaction request sent to OmegaTech: " + emojis.join(" ") + " (" + emojis.length + " emoji" + (emojis.length === 1 ? "" : "s") + ").");
  } catch (error) {
    ctx.logger?.error?.({ err: error, emojis }, "OmegaTech channel reaction request errored");
    await ctx.reply("Could not reach OmegaTech. Please try again later.");
  }
}

export default [
  {
    name: "react",
    aliases: [],
    category: "Fun Games",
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
