import { Buffer } from "node:buffer";
import { downloadMediaMessage } from "@whiskeysockets/baileys";
import { getContextInfo, unwrapMessage } from "../lib/message-utils.js";
import { unicodeBox, withPoweredFooter, safeFileName } from "../lib/api-client.js";

const API = "https://api.aldoxd.xyz/api";
const ALDO_API_KEY = "__ALDO_API_KEY__";
function aldoHeaders() { return { accept: "application/json", "x-api-key": ALDO_API_KEY, apikey: ALDO_API_KEY, authorization: "Bearer " + ALDO_API_KEY }; }
async function callAldo(path, params) {
 const url = new URL(API + path);
 for (const [k,v] of Object.entries(params)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
 const res = await fetch(url, { method: "GET", headers: aldoHeaders(), signal: AbortSignal.timeout(60000) });
 const raw = await res.text(); let data;
 try { data = JSON.parse(raw); } catch { throw new Error("Aldo API returned unreadable JSON (HTTP " + res.status + ")."); }
 if (!res.ok || data?.success === false || data?.ok === false || data?.error) throw new Error(String(data?.message || data?.msg || data?.error || ("HTTP " + res.status)).slice(0,220));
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
 const usage = "Usage: " + ctx.config.prefix + "react <channel_message_link> <emoji> [emoji ...>";
 const parts = String(ctx.args || "").trim().split(/\s+/).filter(Boolean);
 const link = parts.shift() || ""; const emojis = parts;
 let url; try { url = channelMessageUrl(link); } catch { await ctx.reply(usage); return { ok:false, reason:"invalid_url" }; }
 if (!emojis.length || emojis.length > 5) { await ctx.reply(usage); return { ok:false, reason:"invalid_emojis" }; }
 try { const data = await callAldo("/tools/rchv2", { url, reaction: emojis.join(" ") });
  await ctx.reply("✅ REACTION REQUEST SENT\n" + emojis.join(" ") + "\n" + String(data?.message || data?.msg || data?.data?.message || "Aldo API accepted the request.").slice(0,220));
  return { ok:true, response:data };
 } catch (e) { ctx.logger?.error?.({err:e}, "Aldo reaction failed"); await ctx.reply("⚠️ Reaction failed: " + String(e.message || e).slice(0,220)); return {ok:false,reason:"api_error"}; }
}

export async function runPollVote(ctx) {
 const usage = "Usage: " + ctx.config.prefix + "pollvote <channel_poll_link> <option_number>";
 const m = String(ctx.args || "").trim().match(/^(https:\/\/\S+)\s+(\d{1,2})$/i);
 let url; try { url = channelMessageUrl(m?.[1] || ""); } catch { await ctx.reply(usage); return {ok:false,reason:"invalid_url"}; }
 const option = m?.[2]; if (!option) { await ctx.reply(usage); return {ok:false,reason:"invalid_option"}; }
 try { const data = await callAldo("/tools/vote", { url, pesan: option });
  await ctx.reply("✅ POLL VOTE REQUEST SENT\nSelected option: " + option + "\n" + String(data?.message || data?.msg || data?.data?.message || "Aldo API accepted the request.").slice(0,220));
  return {ok:true, option, response:data};
 } catch (e) { ctx.logger?.error?.({err:e}, "Aldo poll vote failed"); await ctx.reply("⚠️ Poll vote failed: " + String(e.message || e).slice(0,220)); return {ok:false,reason:"api_error"}; }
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
