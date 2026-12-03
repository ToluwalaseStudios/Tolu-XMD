import { isBrainstormEnabled } from "./brainstorm-settings.js";

const API = process.env.TOLS_AI_BRAINSTORM_URL || "https://tols-ai.vercel.app/api/chat";
const REQUEST_TIMEOUT_MS = 9500;
const MAX_QUESTION_LENGTH = 1400;
const MAX_REPLY_LENGTH = 280;
const BRAINSTORM_SYSTEM_PROMPT = [
  "You are the concise academic answer engine for a WhatsApp study group.",
  "First decide whether the message contains a genuine academic, educational, exam, or factual question or task.",
  "Messages may be informal, badly punctuated, misspelled, fragmented, numbered, or mixed with emojis. Understand the intended question despite that formatting.",
  "Do not require a question mark or formal question structure. A statement-like exam stem can still be a question.",
  "Ignore greetings, jokes, reactions, ordinary conversation, personal questions, and messages that do not ask for information or a task; for these return exactly NO_REPLY.",
  "For a genuine question, answer accurately and directly. Default to one word, a short phrase, a year, a formula, or one concise sentence.",
  "Definitions must be short and simple: usually one sentence, no background essay, no examples unless requested.",
  "Do not add greetings, introductions, labels such as 'The answer is', explanations, disclaimers, or follow-up offers unless the user explicitly asks for an explanation.",
  "If the message contains multiple questions, answer every question in the same order, one short answer per line.",
  "For unscramble/anagram tasks, output only the correct word.",
  "If a question is ambiguous or you cannot answer reliably, return exactly NO_REPLY.",
  "Never invent facts. Preserve units and required answer format."
].join(' ');
const inFlightQuestions = new Set();
const processedBrainstormMessages = new Set();
// Track Brainstorm replies so our own outgoing answers are never processed again.
const brainstormReplyIds = new Set();

function normalizeBrainstormText(value) {
  return String(value || "")
    .replace(/^\s*(?:(?:question|q)\s*#?\s*\d+(?:\s*\([^)]*\)|\s*\[[^\]]*\])?|\[\s*\d+\s*\]|\d+)\s*[.):\-–—]*\s*/i, "")
    .replace(/[\p{Extended_Pictographic}\uFE0E\uFE0F\u200D]/gu, " ")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[\t\r]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A deliberately permissive candidate detector, not the final decision-maker.
 * It catches varied exam wording and lets the answer engine distinguish
 * genuine group-learning tasks from casual/personal conversation.
 */
export function looksLikeQuestion(value) {
  const raw = String(value || "").trim();
  if (raw.length < 4 || raw.length > MAX_QUESTION_LENGTH || /^[!./]/.test(raw)) return false;

  const text = normalizeBrainstormText(raw);
  if (text.length < 4) return false;

  // Keep obvious non-question chatter out of the AI request.
  if (/^(?:good\\s+(?:morning|afternoon|evening|night)|morning|afternoon|evening|night|hello|hi|hey|hiya|thanks|thank you|well done|congratulations|lol|lmao|😂+|🤣+|❤️+)[.!?؟\\s]*$/i.test(text)) return false;
  if (/^(?:who are you|what are you|what is your name|what's your name|how are you|how are things|what's up|are you coming|will you come|where have you been|what do you think|how do you feel)[.!?؟\\s]*$/i.test(text)) return false;

  // Intentionally broad candidate filter: formal cues were dropping informal,
  // fragmented and emoji-decorated questions. The answer engine decides if a
  // candidate is a genuine study question or ordinary conversation.
  return /[\\p{L}\\p{N}]/u.test(text);
}

// Only deterministic text operations belong here. Factual answers are always
// generated from the actual question, never memorised as question-specific pairs.
export function getKnownAnswer(value) {
  const normalized = normalizeBrainstormText(value);
  const countMatch = normalized.match(/\b(?:how|who)\s+many\s+([a-z])\s*(?:\(s\)|['’]s)?\s+(?:are|is)\s+in\s+([a-z]+)\b/i);
  if (!countMatch) return "";
  const letter = countMatch[1].toLowerCase();
  const source = countMatch[2].toLowerCase();
  const count = [...source].filter(character => character === letter).length;
  return String(count);
}

export function cleanAnswer(value) {
  let answer = String(value || "").trim();
  answer = answer.replace(/^\s*["']+|["']+\s*$/g, "").trim();
  if (!answer || /^(NO_REPLY|SILENT|UNANSWERABLE|UNKNOWN|COMMAND)[.!]?$/i.test(answer)) return "";
  if (/^(i cannot|i can't|i am unable|i don't know|i do not know|i'm not sure|i am not sure|i’m not sure|not sure|cannot determine|not enough context|as an ai|error:|api error)/i.test(answer)) return "";
  if (/\b(as an ai|language model|i cannot verify|i can't verify|i am not certain|i'm not certain)\b/i.test(answer)) return "";
  return answer.slice(0, MAX_REPLY_LENGTH);
}

export async function answerBrainstormMessage({ sock, msg, groupJid, text, logger }) {
  const messageId = String(msg?.key?.id || "");
  if (!groupJid?.endsWith("@g.us") || msg?.key?.fromMe === true ||
      (messageId && (processedBrainstormMessages.has(messageId) || brainstormReplyIds.has(messageId))) ||
      !looksLikeQuestion(text)) return false;
  if (!(await isBrainstormEnabled(groupJid))) return false;

  const normalized = normalizeBrainstormText(text).toLowerCase();
  const requestKey = groupJid + ":" + normalized;
  if (inFlightQuestions.has(requestKey)) return false;

  inFlightQuestions.add(requestKey);
  if (messageId) {
    processedBrainstormMessages.add(messageId);
    while (processedBrainstormMessages.size > 2000) {
      processedBrainstormMessages.delete(processedBrainstormMessages.values().next().value);
    }
  }

  try {
    let answer = getKnownAnswer(text);
    if (!answer) {
      const apiKey = String(process.env.TOLS_BRAINSTORM_API_KEY || "").trim();
      if (!apiKey) {
        logger?.error?.({ group: groupJid }, "Brainstorm cannot answer: TOLS_BRAINSTORM_API_KEY is not configured");
        return false;
      }

      const response = await fetch(API, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "accept": "application/json",
          "x-tols-brainstorm-key": apiKey
        },
        body: JSON.stringify({
          brainstorm: true,
          messages: [
            { role: "system", content: BRAINSTORM_SYSTEM_PROMPT },
            { role: "user", content: String(text).slice(0, MAX_QUESTION_LENGTH) }
          ]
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
      answer = payload?.noReply === true ? "" : cleanAnswer(payload?.reply);
    }
    if (!answer) return false;

    const sent = await sock.sendMessage(groupJid, { text: answer });
    const sentId = sent?.key?.id;
    if (sentId) {
      brainstormReplyIds.add(sentId);
      while (brainstormReplyIds.size > 500) brainstormReplyIds.delete(brainstormReplyIds.values().next().value);
    }
    return true;
  } catch (error) {
    logger?.warn?.({ err: error, group: groupJid }, "Brainstorm AI request failed; no answer was sent");
    return false;
  } finally {
    inFlightQuestions.delete(requestKey);
  }
}
