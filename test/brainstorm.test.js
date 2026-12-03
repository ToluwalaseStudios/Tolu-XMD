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
  assert.equal(looksLikeQuestion("Question 22.👨‍🍳✨\n\nHow many times is Deuterium(heavy water) denser than water(H2O)?👨‍🍳\n\nDont give me percentage value.☝️🌚"), true);
  assert.equal(looksLikeQuestion("Q17. 🧪 The MOST important use of hydrogen is?"), true);
});

test("Brainstorm accepts common exam layouts and ignores decorative formatting", () => {
  assert.equal(looksLikeQuestion("22) [CHEMISTRY]\n\nWhat is the formula of washing soda?\n\nAnswer in one line."), true);
  assert.equal(looksLikeQuestion("Please explain osmosis in simple terms."), true);
  assert.equal(looksLikeQuestion("Good evening"), false);
  assert.equal(looksLikeQuestion("Who are you?"), false);
  assert.equal(looksLikeQuestion("How are you?"), false);
  assert.equal(looksLikeQuestion("I will send it later."), false);
});

test("Brainstorm ignores ordinary chat and questions aimed at a person", () => {
  assert.equal(looksLikeQuestion("Good morning everyone"), false);
  assert.equal(looksLikeQuestion("Are you coming?"), false);
  assert.equal(looksLikeQuestion("What do you think?"), false);
  assert.equal(looksLikeQuestion("Can you come online now?"), false);
  assert.equal(looksLikeQuestion("What is your name"), false);
  assert.equal(looksLikeQuestion("What your name"), false);
});

test("Brainstorm recognises word-game and counting instructions", () => {
  assert.equal(looksLikeQuestion("Unscramble the word alrilog"), true);
  assert.equal(looksLikeQuestion("Unjumble these letters: tca"), true);
  assert.equal(looksLikeQuestion("Count the number of vowels in education"), true);
});

test("Brainstorm letter counting is generic and naturally phrased", () => {
  assert.equal(getKnownAnswer("How many i(s) are in ghajabanissiaaoaoassisusidssiisiszsizizizizznejdi"), "The letter i appears 12 times.");
  assert.equal(getKnownAnswer("How many a's are in banana?"), "The letter a appears 3 times.");
});

test("Brainstorm does not hardcode individual factual or unscramble answers", () => {
  assert.equal(getKnownAnswer("When was the ₦1000 note introduced in Nigeria?"), "");
  assert.equal(getKnownAnswer("Unscramble the word alrilog"), "");
});

test("Brainstorm suppresses empty, uncertain, error and command-style responses", () => {
  assert.equal(cleanAnswer("NO_REPLY"), "");
  assert.equal(cleanAnswer("UNANSWERABLE"), "");
  assert.equal(cleanAnswer("API error: unavailable"), "");
  assert.equal(cleanAnswer("I cannot verify this"), "");
  assert.equal(cleanAnswer("Command."), "");
  assert.equal(cleanAnswer("Paris"), "Paris");
});
