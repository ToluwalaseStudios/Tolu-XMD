import { isBrainstormEnabled } from "./brainstorm-settings.js";

const API = process.env.TOLS_AI_BRAINSTORM_URL || "https://tols-ai.vercel.app/api/chat";
const REQUEST_TIMEOUT_MS = 9500;
const MAX_QUESTION_LENGTH = 1400;
const MAX_REPLY_LENGTH = 1000;
const inFlightQuestions = new Set();
const processedBrainstormMessages = new Set();
// Track Brainstorm replies so our own outgoing answers are never processed again.
const brainstormReplyIds = new Set();

function normalizeBrainstormText(value) {
  return String(value || "")
    .replace(/^\\s*(?:(?:question|q)\\s*#?\\s*\\d+(?:\\s*\\([^)]*\\)|\\s*\\[[^\\]]*\\])?|\\[\\s*\\d+\\s*\\]|\\d+)\\s*[.):\\-–—]*\\s*/i, "")
    .replace(/[\\p{Extended_Pictographic}\\uFE0E\\uFE0F\\u200D]/gu, " ")
    .replace(/[\\u200B-\\u200D\\uFEFF]/g, "")
    .replace(/[\\t\\r]+/g, " ")
    .replace(/\\s+/g, " ")
    .trim();
}

/**
 * A deliberately permissive candidate detector, not the final decision-maker.
 * It catches varied exam wording and lets the answer engine distinguish
 * genuine group-learning tasks from casual/personal conversation.
 */
export function looksLikeQuestion(value) {
  const raw = String(value || "").trim();
  if (raw.length < 3 || raw.length > MAX_QUESTION_LENGTH || /^[!./]/.test(raw)) return false;

  const text = normalizeBrainstormText(raw);
  if (text.length < 3) return false;

  // Obvious social messages should never consume an AI request.
  if (/^(?:good\\s+(?:morning|afternoon|evening|night)|morning|afternoon|evening|night|hello|hi|hey|hiya|thanks|thank you|well done|congratulations|lol|lmao|😂+|🤣+|❤️+)[.!?؟\\s]*$/i.test(text)) return false;

  // Personal questions about the bot or casual group logistics are not study prompts.
  if (/^(?:who are you|what are you|what is your name|what's your name|what is your name|how are you|how are things|what's up|are you coming|will you come|where have you been|what do you think|how do you feel)[.!?؟\\s]*$/i.test(text)) return false;

  const hasTaskVerb = /\\b(?:define|explain|describe|name|list|calculate|solve|prove|state|give|identify|differentiate|compare|contrast|derive|expand|simplify|evaluate|find|determine|mention|outline|write|unscramble|unjumble|rearrange|anagram|count|balance|classify|complete|convert|interpret|illustrate|discuss|summarize|translate|select|choose)\\b/i.test(text);
  const hasQuestionCue = /\\b(?:which|what|why|how|when|where|who|whom|whose|formula|meaning|definition|capital|currency|population|largest|smallest|longest|shortest|symbol|function|purpose|cause|effect|result|value|answer)\\b/i.test(text);

  // Do not treat a personal request as a group question unless it clearly asks
  // for an academic operation (e.g. "Can you explain osmosis?").
  const personalWrapper = /^(?:are you|aren't you|do you|don't you|did you|will you|would you|could you|can you|have you|what do you think|how do you feel)\\b/i.test(text);
  const academicOperation = /\\b(?:explain|define|describe|calculate|solve|identify|state|list|mention|derive|evaluate|find|determine|compare|differentiate|summarize|translate|balance|classify|unscramble|unjumble|count|which|what|why|how|when|where|who|formula|meaning|definition|capital|currency|symbol|function|purpose)\\b/i.test(text);
  if (personalWrapper && !academicOperation) return false;

  // Question marks anywhere in a formatted post count, including exam stems
  // such as "The MOST important use of hydrogen is?".
  if (/[?？]/.test(text)) return true;

  // Questions often arrive as fragments or statements without punctuation.
  if (hasTaskVerb || hasQuestionCue) return true;
  if (/\\b(?:is|are|was|were|means|stands for|known as|used for|responsible for|caused by|refers to)\\s*$/i.test(text)) return true;
  if (/^(?:anyone know|does anyone know|does anybody know|can someone explain|can anybody explain|please)\\b/i.test(text)) return true;

  return false;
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

// Only deterministic text operations belong here. Factual answers are always
// generated from the actual question, never memorised as question-specific pairs.
export function getKnownAnswer(value) {
  const normalized = normalizeBrainstormText(value);
  const countMatch = normalized.match(/\\b(?:how|who)\\s+many\\s+([a-z])\\s*(?:\\(s\\)|['’]s)?\\s+(?:are|is)\\s+in\\s+([a-z]+)\\b/i);
  if (!countMatch) return "";
  const letter = countMatch[1].toLowerCase();
  const source = countMatch[2].toLowerCase();
  const count = [...source].filter(character => character === letter).length;
  return String(count);
}

export function cleanAnswer(value) {
  let answer = String(value || "").trim();
  answer = answer.replace(/^\\s*["']+|["']+\\s*$/g, "").trim();
  if (!answer || /^(NO_REPLY|SILENT|UNANSWERABLE|UNKNOWN|COMMAND)[.!]?$/i.test(answer)) return "";
  if (/^(i cannot|i can't|i am unable|i don't know|i do not know|i'm not sure|i am not sure|i’m not sure|not sure|cannot determine|not enough context|as an ai|error:|api error)/i.test(answer)) return "";
  if (/\\b(as an ai|language model|i cannot verify|i can't verify|i am not certain|i'm not certain)\\b/i.test(answer)) return "";
  return answer.slice(0, MAX_REPLY_LENGTH);
}

export async function answerBrainstormMessage({ sock, msg, groupJid, text, logger }) {
  const messageId = String(msg?.key?.id || "");
  if (!groupJid?.endsWith("@g.us") ||
      (messageId && (processedBrainstormMessages.has(messageId) || brainstormReplyIds.has(messageId))) ||
      isDirectedAtSomeone(msg) || !looksLikeQuestion(text)) return false;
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
    return true;
  } catch (error) {
    logger?.debug?.({ err: error, group: groupJid }, "Brainstorm AI stayed silent after an unavailable or invalid response");
    return false;
  } finally {
    inFlightQuestions.delete(requestKey);
  }
}
