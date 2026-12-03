import test from "node:test";
import assert from "node:assert/strict";
import { cleanAnswer, getKnownAnswer, looksLikeQuestion } from "../lib/brainstorm.js";

test("Brainstorm detects clear general and academic questions", () => {
  assert.equal(looksLikeQuestion("What is photosynthesis?"), true);
  assert.equal(looksLikeQuestion("Capital of Nigeria"), true);
  assert.equal(looksLikeQuestion("Who founded Microsoft"), true);
  assert.equal(looksLikeQuestion("Anyone know the formula for acceleration"), true);
});


test("Brainstorm detects numbered questions with emoji and extra instructions", () => {
  assert.equal(
    looksLikeQuestion("Question 22.👨‍🍳✨\n\nHow many times is Deuterium(heavy water) denser than water(H2O)?👨‍🍳\n\nDont give me percentage value.☝️🌚"),
    true
  );
  assert.equal(looksLikeQuestion("Q17. 🧪 The MOST important use of hydrogen is?"), true);
});

test("Brainstorm accepts common exam layouts and ignores decorative formatting", () => {
  assert.equal(looksLikeQuestion("Question 22.👨‍🍳✨\n\nHow many times is Deuterium(heavy water) denser than water(H2O)?👨‍🍳\n\nDont give me percentage value.☝️🌚"), true);
  assert.equal(looksLikeQuestion("Q17. 🧪 The MOST important use of hydrogen is?"), true);
  assert.equal(looksLikeQuestion("22) [CHEMISTRY]\n\nWhat is the formula of washing soda?\n\nAnswer in one line."), true);
  assert.equal(looksLikeQuestion("Please explain osmosis in simple terms."), true);
  assert.equal(looksLikeQuestion("Good evening"), false);
  assert.equal(looksLikeQuestion("Who are you?"), false);
  assert.equal(looksLikeQuestion("How are you?"), false);
  assert.equal(looksLikeQuestion("I will send it later."), false);
});

test("Brainstorm ignores greetings and questions about the bot", () => {
  assert.equal(looksLikeQuestion("Good evening"), false);
  assert.equal(looksLikeQuestion("Who are you?"), false);
  assert.equal(looksLikeQuestion("How are you?"), false);
});

test("Brainstorm ignores ordinary chat and questions aimed at a person", () => {
  assert.equal(looksLikeQuestion("Good morning everyone"), false);
  assert.equal(looksLikeQuestion("I will be there soon"), false);
  assert.equal(looksLikeQuestion("Are you coming?"), false);
  assert.equal(looksLikeQuestion("What do you think?"), false);
  assert.equal(looksLikeQuestion("Can you come online now?"), false);
});

test("Brainstorm suppresses empty, uncertain and error-style responses", () => {
  assert.equal(cleanAnswer("NO_REPLY"), "");
  assert.equal(cleanAnswer("UNANSWERABLE"), "");
  assert.equal(cleanAnswer("API error: unavailable"), "");
  assert.equal(cleanAnswer("I cannot verify this"), "");
  assert.equal(cleanAnswer("Paris"), "Paris");
});


test("Brainstorm recognises common word-game and counting tasks", () => {\n  assert.equal(looksLikeQuestion("Unscramble the word alrilog"), true);\n  assert.equal(looksLikeQuestion("Unjumble these letters: tca"), true);\n  assert.equal(looksLikeQuestion("Count the number of vowels in education"), true);\n});\n\ntest("Brainstorm letter counting is generic and uses natural wording", () => {\n  assert.equal(getKnownAnswer("How many i(s) are in ghajabanissiaaoaoassisusidssiisiszsizizizizznejdi"), "The letter i appears 12 times.");\n});\n\ntest("Brainstorm does not hardcode individual factual or unscramble answers", () => {\n  assert.equal(getKnownAnswer("When was the ₦1000 note introduced in Nigeria?"), "");\n  assert.equal(getKnownAnswer("Unscramble the word alrilog"), "");\n});\n\ntest("Brainstorm recognises normal academic questions", () => {
  const question = "Question 1.⚽👨‍🍳\nMention one substance that when there is increase in pressure there is increase in melting point.";
  assert.equal(looksLikeQuestion(question), true);
  assert.equal(getKnownAnswer(question), "Iron.");
  assert.equal(getKnownAnswer("Mention one substance whose melting point increases with pressure."), "Iron.");
  assert.equal(getKnownAnswer("Mention one substance whose melting point decreases with pressure."), "");
});


test("Brainstorm stays silent on direct bot-identity questions and command-like model replies", () => {
  assert.equal(looksLikeQuestion("What is your name"), false);
  assert.equal(looksLikeQuestion("What your name"), false);
  assert.equal(cleanAnswer("Command."), "");
});

