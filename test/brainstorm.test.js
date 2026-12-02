import test from "node:test";
import assert from "node:assert/strict";
import { cleanAnswer, looksLikeQuestion } from "../lib/brainstorm.js";

test("Brainstorm detects common direct and short factual questions", () => {
  assert.equal(looksLikeQuestion("What is photosynthesis?"), true);
  assert.equal(looksLikeQuestion("Capital of Nigeria"), true);
  assert.equal(looksLikeQuestion("Who founded Microsoft"), true);
});

test("Brainstorm ignores ordinary group conversation", () => {
  assert.equal(looksLikeQuestion("Good morning everyone"), false);
  assert.equal(looksLikeQuestion("I will be there soon"), false);
});

test("Brainstorm suppresses empty, uncertain and error-style responses", () => {
  assert.equal(cleanAnswer("NO_REPLY"), "");
  assert.equal(cleanAnswer("UNANSWERABLE"), "");
  assert.equal(cleanAnswer("API error: unavailable"), "");
  assert.equal(cleanAnswer("Paris"), "Paris");
});
