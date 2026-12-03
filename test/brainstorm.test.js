import test from "node:test";
import assert from "node:assert/strict";
import { cleanAnswer, getKnownAnswer, looksLikeQuestion } from "../lib/brainstorm.js";

test("Brainstorm detects academic questions with varied wording", () => {
  assert.equal(looksLikeQuestion("What is photosynthesis?"), true);
  assert.equal(looksLikeQuestion("Capital of Nigeria"), true);
  assert.equal(looksLikeQuestion("Who founded Microsoft"), true);
  assert.equal(looksLikeQuestion("Anyone know the formula for acceleration"), true);
  assert.equal(looksLikeQuestion("The MOST important use of hydrogen is?"), true);
  assert.equal(looksLikeQuestion("One substance whose melting point rises when pressure increases"), true);
});

test("Brainstorm detects WhatsApp exam formatting, emojis and question numbering", () => {
  assert.equal(looksLikeQuestion("Question 1.⚽👨‍🍳 Mention one substance that when there is increase in pressure there is increase in melting point."), true);
  assert.equal(looksLikeQuestion("Question 28, last one for today!👨‍🍳🧘🏿‍♂️❤️\nWhich term in the purification of water is used in the removal of dissolved gases/gaseous pollutants?"), true);
  assert.equal(looksLikeQuestion("Question 17. Chemistry olevel 👨‍🍳\n\nThe MOST important use of hydrogen is?"), true);
  assert.equal(looksLikeQuestion("22) [CHEMISTRY]\n\nWhat is the formula of washing soda?\n\nAnswer in one line."), true);
});

test("Brainstorm recognises tasks even when phrased as requests", () => {
  assert.equal(looksLikeQuestion("Please explain osmosis in simple terms."), true);
  assert.equal(looksLikeQuestion("Can you explain photosynthesis?"), true);
  assert.equal(looksLikeQuestion("Does photosynthesis require light"), true);
  assert.equal(looksLikeQuestion("Unscramble the word alrilog"), true);
  assert.equal(looksLikeQuestion("Unjumble these letters: tca"), true);
  assert.equal(looksLikeQuestion("Count the number of vowels in education"), true);
  assert.equal(looksLikeQuestion("When was the #1000 notes introduced in Nigeria?"), true);
});

test("Brainstorm ignores normal conversation and personal prompts", () => {
  assert.equal(looksLikeQuestion("Good morning everyone"), false);
  assert.equal(looksLikeQuestion("Good evening"), false);
  assert.equal(looksLikeQuestion("Who are you?"), false);
  assert.equal(looksLikeQuestion("What is your name?"), false);
  assert.equal(looksLikeQuestion("How are you?"), false);
  assert.equal(looksLikeQuestion("Are you coming?"), false);
  assert.equal(looksLikeQuestion("Can you come online now?"), false);
  assert.equal(looksLikeQuestion("Does anyone know where the meeting is?"), true);
  assert.equal(looksLikeQuestion("What do you think?"), false);
  assert.equal(looksLikeQuestion("I will send it later."), false);
  assert.equal(looksLikeQuestion("This is really good."), false);
  assert.equal(looksLikeQuestion("I had a great day today."), false);
  assert.equal(looksLikeQuestion("alrilog"), false);
});

test("Brainstorm handles only generic deterministic counting locally", () => {
  assert.equal(getKnownAnswer("How many a's are in banana?"), "3");
  assert.equal(getKnownAnswer("How many i(s) are in mississippi?"), "4");
  assert.equal(getKnownAnswer("When was the ₦1000 note introduced in Nigeria?"), "");
  assert.equal(getKnownAnswer("Unscramble the word alrilog"), "");
  assert.equal(getKnownAnswer("Mention one substance whose melting point rises with pressure"), "");
});

test("Brainstorm suppresses empty, uncertain, error and command-style responses", () => {
  assert.equal(cleanAnswer("NO_REPLY"), "");
  assert.equal(cleanAnswer("UNANSWERABLE"), "");
  assert.equal(cleanAnswer("API error: unavailable"), "");
  assert.equal(cleanAnswer("I cannot verify this"), "");
  assert.equal(cleanAnswer("Command."), "");
  assert.equal(cleanAnswer("Paris"), "Paris");
});
