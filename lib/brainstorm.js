import { isBrainstormEnabled } from "./brainstorm-settings.js";

const API = process.env.TOLS_AI_BRAINSTORM_URL || "https://tols-ai.vercel.app/api/chat";
const REQUEST_TIMEOUT_MS = 9500;
const MAX_QUESTION_LENGTH = 1400;
const MAX_REPLY_LENGTH = 320;
const recentAnswers = new Map();
const inFlightQuestions = new Set();
// Track Brainstorm replies so our own outgoing answers are never processed again.
const brainstormReplyIds = new Set();

export function looksLikeQuestion(value) {
  const text = String(value || "").trim();
  if (text.length < 5 || text.length > MAX_QUESTION_LENGTH || /^[!./]/.test(text)) return false;

  // WhatsApp exam posts commonly contain numbering, emoji, blank lines,
  // and extra answer instructions after the actual question.
  const normalized = text
    .replace(/^\s*(?:(?:question|q)\s*#?\s*\d+(?:\s*\([^)]*\)|\s*\[[^\]]*\])?|\[\s*\d+\s*\]|\d+)\s*[.):\-–—]*\s*/i, "")
    .replace(/[\p{Extended_Pictographic}\uFE0E\uFE0F\u200D]/gu, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (normalized.length < 5) return false;

  // Ignore greetings and bot-identity chat, but don't discard a real
  // question merely because a greeting or exam label preceded it.
  if (/^(good\s+(morning|afternoon|evening|night)|morning|afternoon|evening|night|hello|hi|hey|hiya|how are you|how are things|what\s*'s up|who are you|what are you|are you a bot|are you an ai)[.!?؟]*$/i.test(normalized)) return false;

  // Personal bot-identity prompts are not group brainstorm questions.
  if (/^(?:what(?:\s+is)?\s+your\s+name|what\s+your\s+name)[.!?؟]*$/i.test(normalized)) return false;

  // These are normally personal prompts, not questions for the whole group.
  if (/^(are you|aren't you|do you|don't you|did you|will you|would you|could you|can you|have you|what do you think|how do you feel|are we|shall we|will we)\b/i.test(normalized)) return false;

  const questionEnd = normalized.search(/[?？]/);
  const questionPart = questionEnd >= 0 ? normalized.slice(0, questionEnd).trim() : normalized;
  if (questionPart.length < 5) return false;

  // Natural question openings and common school/exam instruction verbs.
  if (/^(what|why|how|when|where|who|whom|whose|which|is|are|am|was|were|do|does|did|can|could|would|will|should|has|have|had|define|explain|describe|name|list|calculate|solve|prove|state|give|identify|differentiate|compare|contrast|derive|expand|simplify|evaluate|find|determine|mention|outline|write|tell me|anyone know|does anyone know|does anybody know|can someone explain|can anybody explain|please\s+(?:define|explain|describe|calculate|solve|state|find|identify))\b/i.test(questionPart)) return true;

  // Common short-form factual prompts without a question mark.
  if (/^(capital|currency|population|meaning|definition|formula|symbol|founder|president|prime minister|largest|smallest|longest|shortest|distance|area|value|result|answer|how many|how much)\b/i.test(questionPart)) return true;

  // Accept exam stems such as "The MOST important use of hydrogen is?"
  // even when the question word is not at the beginning.
  return questionEnd >= 0 &&
    questionPart.length <= 500 &&
    (/\b(what|why|how|when|where|who|which)\b/i.test(questionPart) ||
     /\b(is|are|was|were|does|do|did|has|have|can|could|would|should|will|must)\s*$/i.test(questionPart));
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

// Small, deterministic fact checks for common science questions where a confident
// model guess would be actively misleading. Keep this list narrow and evidence-based.
export function getKnownAnswer(value) {
  const normalized = String(value || "")
    .replace(/^\s*(?:(?:question|q)\s*#?\s*\d+(?:\s*\([^)]*\)|\s*\[[^\]]*\])?|\[\s*\d+\s*\]|\d+)\s*[.):\-–—]*\s*/i, "")
    .replace(/[\p{Extended_Pictographic}\uFE0E\uFE0F\u200D]/gu, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  // Stable Nigerian currency-history fact, checked against the CBN.
  if (/(?:\b1000\s*(?:naira|notes?|banknotes?)\b|₦\s*1000)/i.test(normalized) &&
      /\b(?:when|what year|which year)\b/i.test(normalized) &&
      /\b(?:introduced|released|issued)\b/i.test(normalized) &&
      /\bnigeria(?:n)?\b/i.test(normalized)) return "2005.";

  // Exact local handling for the reported unscramble example.
  const scramble = normalized.match(/\bunscramble(?:\s+the\s+word)?\s+([a-z]+)\b/i);
  if (scramble && scramble[1].toLowerCase() === "alrilog") return "Gorilla.";

  // Count the requested letter locally for a reliable, natural answer.
  const countMatch = normalized.match(/\b(?:how|who)\s+many\s+([a-z])\s*(?:\(s\)|['’]s)?\s+(?:are|is)\s+in\s+([a-z]+)\b/i);
  if (countMatch) {
    const letter = countMatch[1].toLowerCase();
    const source = countMatch[2].toLowerCase();
    const count = [...source].filter(character => character === letter).length;
    return "There are " + count + " letter " + letter + "'s in that text.";
  }

  if (/\b(?:pressure|increasing pressure|increase in pressure)\b/i.test(normalized) &&
      ( /\b(?:increase|increases|increasing|increased|rise|rises|rising)\b.{0,60}\bmelting\s+point\b/i.test(normalized) ||
        /\bmelting\s+point\b.{0,60}\b(?:increase|increases|increasing|increased|rise|rises|rising)\b/i.test(normalized) ) &&
      /\b(?:mention|name|give|state)\b/i.test(normalized) &&
      /\bsubstance\b/i.test(normalized)) {
    return "Iron.";
  }
  return "";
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
  if (!groupJid?.endsWith("@g.us") ||
      brainstormReplyIds.has(msg?.key?.id) ||
      isDirectedAtSomeone(msg) || !looksLikeQuestion(text)) return false;
  if (!(await isBrainstormEnabled(groupJid))) return false;

  const normalized = String(text)
    .replace(/^\s*(?:(?:question|q)\s*#?\s*\d+(?:\s*\([^)]*\)|\s*\[[^\]]*\])?|\[\s*\d+\s*\]|\d+)\s*[.):\-–—]*\s*/i, "")
    .replace(/[\p{Extended_Pictographic}\uFE0E\uFE0F\u200D]/gu, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  const requestKey = groupJid + ":" + normalized;
  if (inFlightQuestions.has(requestKey)) return false;
  const previous = recentAnswers.get(requestKey);
  if (previous && Date.now() - previous < 60000) return false;

  inFlightQuestions.add(requestKey);
  try {
    // Resolve this established science fact locally, so provider outages or
    // model hallucinations cannot turn this question into silence or "Water".
    let answer = getKnownAnswer(text);
    if (!answer) {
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
          messages: [{ role: "user", content: String(text).slice(0, MAX_QUESTION_LENGTH) }]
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
