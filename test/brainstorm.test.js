import test from "node:test";
import assert from "node:assert/strict";
import { cleanAnswer, looksLikeQuestion } from "../lib/brainstorm.js";

test("Brainstorm detects clear general and academic questions", () => {
  assert.equal(looksLikeQuestion("What is photosynthesis?"), true);
  assert.equal(looksLikeQuestion("Capital of Nigeria"), true);
  assert.equal(looksLikeQuestion("Who founded Microsoft"), true);
  assert.equal(looksLikeQuestion("Anyone know the formula for acceleration"), true);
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
