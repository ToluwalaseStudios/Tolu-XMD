import { isBrainstormEnabled } from "./brainstorm-settings.js";

const API = process.env.TOLS_AI_BRAINSTORM_URL || "https://tols-ai.vercel.app/api/chat";
const REQUEST_TIMEOUT_MS = 9500;
const MAX_REPLY_LENGTH = 320;
const recentAnswers = new Map();
const inFlightQuestions = new Set();
// Track Brainstorm replies so our own outgoing answers are never processed again.
const brainstormReplyIds = new Set();

export function looksLikeQuestion(value) {
  const text = String(value || "").trim();
  if (text.length < 5 || text.length > 700 || /^[!./]/.test(text)) return false;

  // Strip common exam numbering and decorative emoji before classifying.
  // WhatsApp questions often arrive as: "Question 22. [emoji]\\n\\nHow many...?"
  const normalized = text
    .replace(/^\\s*(?:question|q)\\s*#?\\d+\\s*[.):\\-–—]*\\s*/i, "")
    .replace(/[\\p{Extended_Pictographic}\\uFE0E\\uFE0F\\u200D]/gu, "")
    .replace(/\\s+/g, " ")
    .trim();
  if (normalized.length < 5) return false;
  // Greetings and questions about the bot are not group-study questions.
  if (/^(good\s+(morning|afternoon|evening|night)|morning|afternoon|evening|night|hello|hi|hey|hiya|how are you|how are things|what\s*\x27?s up|who are you|what are you|are you a bot|are you an ai)\b[.!?؟]*$/i.test(normalized)) return false;
  // Avoid butting into personal questions aimed at another group member.
  if (/^(are you|aren't you|do you|don't you|did you|will you|would you|could you|can you|have you|what do you think|how do you feel|are we|shall we|will we)\b/i.test(normalized)) return false;

  // Accept ordinary questions and exam-style stems such as "The MOST important use of hydrogen is?".
  return /^(what|why|how|when|where|who|whom|whose|which|is|are|am|was|were|do|does|did|can|could|would|will|should|has|have|had|define|explain|describe|name|list|calculate|solve|tell me|anyone know|does anyone know|does anybody know|can someone explain|can anybody explain|capital|currency|population|meaning|definition|formula|symbol|founder|president|prime minister|largest|smallest|longest|shortest|distance|area|value|result|answer|how many|how much)\b/i.test(normalized) ||
    /^(what'?s|who'?s|where'?s|when'?s|how'?s)\b/i.test(normalized) ||
    (/^.{5,220}[?？]$/.test(normalized) &&
      (/\b(what|why|how|when|where|who|which|is|are|was|were|do|does|did|can|could|would|will|should|has|have|had)\b/i.test(normalized) ||
       /\b(is|are|was|were|does|do|did|has|have|can|could|would|should|will)\s*[?？]$/i.test(normalized)));
}

function isDirectedAtSomeone(msg) {
  const message = msg?.message || {};
  const contextInfo =
    message.extendedTextMessage?.contextInfo ||
    message.ephemeralMessage?.message?.extendedTextMessage?.contextInfo ||
    message.viewOnceMessageV2?.message?.extendedTextMessage?.contextInfo ||
    message.documentWithCaptionMessage?.message?.extendedTextMessage?.contextInfo;

  return Boolean(
    contextInfo?.stanzaId ||
    (Array.isArray(contextInfo?.mentionedJid) && contextInfo.mentionedJid.length)
  );
}

export function cleanAnswer(value) {
  let answer = String(value || "").trim();
  answer = answer.replace(/^\s*["']+|["']+\s*$/g, "").trim();
  if (!answer || /^(NO_REPLY|SILENT|UNANSWERABLE|UNKNOWN)[.!]?$/i.test(answer)) return "";
  if (/^(i cannot|i can't|i am unable|i don't know|i do not know|i'm not sure|i am not sure|i’m not sure|not sure|cannot determine|not enough context|as an ai|error:|api error)/i.test(answer)) return "";
  if (/\b(as an ai|language model|i cannot verify|i can't verify|i am not certain|i'm not certain)\b/i.test(answer)) return "";
  return answer.slice(0, MAX_REPLY_LENGTH);
}

export async function answerBrainstormMessage({ sock, msg, groupJid, text, logger }) {
  if (!groupJid?.endsWith("@g.us") ||
      brainstormReplyIds.has(msg?.key?.id) ||
      isDirectedAtSomeone(msg) || !looksLikeQuestion(text)) return false;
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

    const sent = await sock.sendMessage(groupJid, { text: answer });
    const sentId = sent?.key?.id;
    if (sentId) {
      brainstormReplyIds.add(sentId);
      while (brainstormReplyIds.size > 500) brainstormReplyIds.delete(brainstormReplyIds.values().next().value);
    }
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
