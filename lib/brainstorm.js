import { requestExternalJson } from "./api-client.js";
import { isBrainstormEnabled } from "./brainstorm-settings.js";

const API = "https://api.omegatech.app/api/ai/Chatbot";
const REQUEST_TIMEOUT_MS = 6000;
const MAX_REPLY_LENGTH = 1800;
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
    const prompt = [
      "You are answering a question in a fast-moving WhatsApp group chat.",
      "Answer naturally, accurately, and as briefly as the question allows.",
      "If one word is enough, output one word only. Do not add greetings, labels, explanations, or AI references.",
      "If the message is not a genuine question, is directed at a specific person, is unclear, or cannot be answered reliably, output exactly NO_REPLY.",
      "Never guess or invent facts. For current or changing facts, answer only if you are confident.",
      "Output only the answer or NO_REPLY.",
      "",
      "Group message: " + String(text).slice(0, 900)
    ].join("\n");

    const payload = await requestExternalJson(API, {
      action: "chat",
      message: prompt,
      needSearch: false
    }, REQUEST_TIMEOUT_MS);

    const candidates = [
      payload?.data?.reply, payload?.reply, payload?.data?.response,
      payload?.response, payload?.answer, payload?.text, payload?.data?.text
    ];
    const raw = candidates.find(value => typeof value === "string" && value.trim());
    const answer = cleanAnswer(raw);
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
