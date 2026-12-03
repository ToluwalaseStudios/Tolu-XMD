import { isBrainstormEnabled } from "./brainstorm-settings.js";

const API = process.env.TOLS_AI_BRAINSTORM_URL || "https://tols-ai.vercel.app/api/chat";
const REQUEST_TIMEOUT_MS = 9500;
const MAX_REPLY_LENGTH = 700;
const recentAnswers = new Map();
const inFlightQuestions = new Set();

export function looksLikeQuestion(value) {
  const text = String(value || "").trim();
  if (text.length < 4 || text.length > 900) return false;
  if (/[?？]\s*$/.test(text)) return true;
  return /^(what|why|how|when|where|who|whom|whose|which|is|are|am|was|were|do|does|did|can|could|would|will|should|has|have|had|define|explain|describe|name|list|calculate|solve|tell me|anyone know|does anyone know|can someone explain|capital|currency|population|meaning|definition|formula|symbol|founder|president|prime minister|largest|smallest|longest|shortest|distance|area|value|result|answer)\b/i.test(text) ||
    /^(what'?s|who'?s|where'?s|when'?s|how'?s)\b/i.test(text);
}

export function cleanAnswer(value) {
  let answer = String(value || "").trim();
  answer = answer.replace(/^\s*["'`]+|["'`]+\s*$/g, "").trim();
  if (!answer || /^(NO_REPLY|SILENT|UNANSWERABLE|UNKNOWN)[.!]?$/i.test(answer)) return "";
  if (/^(i cannot|i can't|i am unable|i don't know|i do not know|i'm not sure|i am not sure|i’m not sure|not sure|cannot determine|not enough context|as an ai|error:|api error)/i.test(answer)) return "";
  return answer.slice(0, MAX_REPLY_LENGTH);
}

export async function answerBrainstormMessage({ sock, msg, groupJid, text, logger }) {
  if (!groupJid?.endsWith("@g.us") || msg?.key?.fromMe || !looksLikeQuestion(text)) return false;
  if (!(await isBrainstormEnabled(groupJid))) return false;

  const normalized = String(text).toLowerCase().replace(/\s+/g, " ").trim();
  const requestKey = groupJid + ":" + normalized;
  if (inFlightQuestions.has(requestKey)) return false;
  const previous = recentAnswers.get(requestKey);
  if (previous && Date.now() - previous < 60000) return false;

  inFlightQuestions.add(requestKey);
  try {
    const apiKey = String(process.env.TOLS_BRAINSTORM_API_KEY || "").trim();
    if (!apiKey) return false;

    const response = await fetch(API, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "accept": "application/json",
        "x-tols-brainstorm-key": apiKey
      },
      body: JSON.stringify({
        brainstorm: true,
        messages: [{ role: "user", content: String(text).slice(0, 700) }]
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error("Tols AI returned an unreadable response.");
    }
    if (!response.ok || payload?.error) throw new Error("Tols AI Brainstorm request failed.");
    const answer = payload?.noReply === true ? "" : cleanAnswer(payload?.reply);
    if (!answer) return false;

    await sock.sendMessage(groupJid, { text: answer });
    recentAnswers.set(requestKey, Date.now());
    while (recentAnswers.size > 500) recentAnswers.delete(recentAnswers.keys().next().value);
    return true;
  } catch (error) {
    logger?.debug?.({ err: error, group: groupJid }, "Brainstorm AI stayed silent after an unavailable or invalid response");
    return false;
  } finally {
    inFlightQuestions.delete(requestKey);
  }
}
