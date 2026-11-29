import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createTriviaStore } from "../lib/trivia-store.js";
import { createTriviaEngine } from "../lib/trivia-engine.js";
import { formatTriviaMath } from "../lib/trivia-math-format.js";

const groupJid = "120363012345678901-123456@g.us";

function question(index, answer = "B") {
  return {
    subject: "Biology",
    subcategory: "Cell Biology",
    difficulty: index === 1 ? "hard" : "easy",
    question: "Test question " + index + "?",
    options: { A: "First", B: "Second", C: "Third", D: "Fourth" },
    answer,
    explanation: "Verified explanation " + index + "."
  };
}

async function setup(count = 2) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "tolu-trivia-engine-"));
  const store = createTriviaStore({ filePath: path.join(directory, "trivia.json") });
  await store.addQuestions(Array.from({ length: count }, (_, index) => question(index + 1)));
  await store.updateSettings({ questionCount: count, startCooldownMs: 10000 });
  const timers = [];
  const engine = createTriviaEngine({
    store,
    minOutgoingGapMs: 0,
    schedule: (fn, ms) => {
      const timer = { fn, ms, cancelled: false, unref() {} };
      timers.push(timer);
      return timer;
    },
    cancel: timer => { if (timer) timer.cancelled = true; }
  });
  const sent = [];
  const send = async payload => sent.push(payload.text);
  return { directory, store, engine, timers, sent, send };
}

test("starts one group competition and sends the first question", async () => {
  const state = await setup(2);
  try {
    const result = await state.engine.startGame({
      groupJid,
      subjects: ["Biology"],
      count: 2,
      send: state.send
    });
    assert.equal(result.ok, true);
    assert.equal(result.questionCount, 2);
    assert.equal(state.sent.length, 1);
    assert.match(state.sent[0], /𝐓𝐑𝐈𝐕𝐈𝐀/);
    assert.match(state.sent[0], /Question:\* 1\/2/);
    assert.match(state.sent[0], /Reply A, B, C or D/);
    assert.equal(state.engine.getActiveGame(groupJid).questionNumber, 1);

    const duplicate = await state.engine.startGame({ groupJid, subjects: ["Biology"], send: state.send });
    assert.equal(duplicate.reason, "already_running");
  } finally {
    await rm(state.directory, { recursive: true, force: true });
  }
});

test("each player gets one attempt per question and the first correct answer earns points", async () => {
  const state = await setup(1);
  try {
    await state.engine.startGame({ groupJid, subjects: ["Biology"], count: 1, send: state.send });
    assert.equal(await state.engine.handleAnswer({
      groupJid, senderJid: "2348000000001@s.whatsapp.net", name: "Wrong Player", answer: "A"
    }), true);
    assert.equal(await state.engine.handleAnswer({
      groupJid, senderJid: "2348000000001@s.whatsapp.net", name: "Wrong Player", answer: "B"
    }), true);
    assert.equal(state.engine.getActiveGame(groupJid).participantCount, 1);
    assert.equal(state.engine.getActiveGame(groupJid).scores[0].points, 0);

    await state.engine.handleAnswer({
      groupJid, senderJid: "2348000000002@s.whatsapp.net", name: "Winner", answer: "B"
    });
    assert.equal(state.sent.some(text => text.includes("Winner")), true);
    assert.equal(state.sent.some(text => text.includes("+1")), true);
    assert.equal(state.sent.some(text => text.includes("FINAL LEADERBOARD")), true);
    assert.equal(state.sent.some(text => text.includes("Winner") && text.includes("1 pts")), true);
    assert.equal(state.engine.getActiveGame(groupJid), null);
    const persisted = await state.store.load();
    assert.equal(persisted.questionUsage[groupJid].length, 1);
  } finally {
    await rm(state.directory, { recursive: true, force: true });
  }
});

test("any group participant can stop a running game and receives only that game's leaderboard", async () => {
  const state = await setup(2);
  try {
    await state.engine.startGame({ groupJid, subjects: ["Biology"], count: 2, send: state.send });
    await state.engine.handleAnswer({
      groupJid, senderJid: "2348000000002@s.whatsapp.net", name: "Winner", answer: "B"
    });
    assert.ok(state.engine.getActiveGame(groupJid));
    assert.equal(await state.engine.stopGame(groupJid), true);
    assert.equal(state.engine.getActiveGame(groupJid), null);
    assert.equal(state.sent.some(text => text.includes("COMPETITION STOPPED")), true);
    const persisted = await state.store.load();
    assert.equal(persisted.questionUsage[groupJid], undefined);
    assert.equal(await state.engine.stopGame(groupJid), false);
  } finally {
    await rm(state.directory, { recursive: true, force: true });
  }
});

test("answers outside an active game are ignored and start cooldown is enforced", async () => {
  const state = await setup(2);
  try {
    assert.equal(await state.engine.handleAnswer({
      groupJid, senderJid: "2348000000002@s.whatsapp.net", answer: "A"
    }), false);
    await state.engine.startGame({ groupJid, subjects: ["Biology"], count: 1, send: state.send });
    await state.engine.stopGame(groupJid);
    const next = await state.engine.startGame({
      groupJid, subjects: ["Biology"], count: 1, send: state.send
    });
    assert.equal(next.reason, "cooldown");
  } finally {
    await rm(state.directory, { recursive: true, force: true });
  }
});

test("a correct answer cancels its question timer and stale timeout cannot affect the next question", async () => {
  const state = await setup(2);
  try {
    await state.engine.startGame({
      groupJid, subjects: ["Biology"], count: 2, secondsPerQuestion: 10, send: state.send
    });
    const firstQuestionTimer = state.timers.find(item => item.ms === 10000 && !item.cancelled);
    assert.ok(firstQuestionTimer);

    await state.engine.handleAnswer({
      groupJid, senderJid: "2348000000002@s.whatsapp.net", name: "Winner", answer: "B"
    });
    assert.equal(firstQuestionTimer.cancelled, true);
    assert.equal(state.engine.getActiveGame(groupJid).questionNumber, 2);

    // Simulate a timeout callback that was already queued when cancellation ran.
    firstQuestionTimer.fn();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(state.sent.some(text => text.includes("𝐓𝐈𝐌𝐄")), false);

    const nextQuestionDelay = state.timers.find(item => item.ms === 3000 && !item.cancelled);
    assert.ok(nextQuestionDelay);
    nextQuestionDelay.fn();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.match(state.sent[2], /Question:\* 2\/2/);

    const secondQuestionTimer = state.timers.filter(item => item.ms === 10000).at(-1);
    assert.ok(secondQuestionTimer);
    secondQuestionTimer.fn();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(state.sent.some(text => text.includes("𝐓𝐈𝐌𝐄")), true);
    assert.equal(state.sent.some(text => text.includes("Verified explanation")), true);
  } finally {
    await rm(state.directory, { recursive: true, force: true });
  }
});

test("an unanswered question expires, reveals its answer and completes the game", async () => {
  const state = await setup(1);
  try {
    await state.engine.startGame({
      groupJid, subjects: ["Biology"], count: 1, secondsPerQuestion: 10, send: state.send
    });
    const timer = state.timers.find(item => item.ms === 10000 && !item.cancelled);
    assert.ok(timer);
    timer.fn();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(state.sent.some(text => text.includes("𝐓𝐈𝐌𝐄")), true);
    assert.equal(state.sent.some(text => text.includes("Answer:* B")), true);
    assert.equal(state.sent.some(text => text.includes("FINAL LEADERBOARD")), true);
    assert.equal(state.engine.getActiveGame(groupJid), null);
  } finally {
    await rm(state.directory, { recursive: true, force: true });
  }
});

test("a question pool smaller than the requested count is reduced without duplicates", async () => {
  const state = await setup(2);
  try {
    const result = await state.engine.startGame({
      groupJid, subjects: ["Biology"], count: 10, send: state.send
    });
    assert.equal(result.ok, true);
    assert.equal(result.questionCount, 2);
    assert.equal(result.reduced, true);
    assert.equal(new Set(state.engine.getActiveGame(groupJid).scores.map(item => item.id)).size, 0);
  } finally {
    await rm(state.directory, { recursive: true, force: true });
  }
});

test("formats common LaTeX expressions as readable WhatsApp text", () => {
  assert.equal(formatTriviaMath("$5\\\\ \\\\text{Hz}$"), "5 Hz");
  assert.equal(formatTriviaMath("$10.0\\\\ \\\\text{m s}^{-1}$"), "10.0 m s⁻¹");
  assert.equal(formatTriviaMath("$\\\\frac{1}{2}mv^2$"), "(1)/(2)mv²");
  assert.equal(formatTriviaMath("$\\\\sqrt{25}+\\\\alpha$"), "√(25)+α");
});


test("setup choices are isolated to the participant who initiated each group setup", async () => {
  const state = await setup(2);
  try {
    const playerA = "2348000000001@s.whatsapp.net";
    const playerB = "2348000000002@s.whatsapp.net";
    const sentA = [];
    const sentB = [];
    await state.engine.beginSetup({ groupJid, senderJid: playerA, send: async payload => sentA.push(payload.text) });
    await state.engine.beginSetup({ groupJid, senderJid: playerB, send: async payload => sentB.push(payload.text) });
    assert.match(sentA[0], /STEP 1/);
    assert.match(sentB[0], /STEP 1/);
    assert.equal(await state.engine.handleSetupReply({ groupJid, senderJid: playerA, text: "1" }), true);
    assert.match(sentA.at(-1), /ALL TOPICS/);
    assert.equal(await state.engine.handleSetupReply({ groupJid, senderJid: playerB, text: "1" }), true);
    assert.match(sentB.at(-1), /ALL TOPICS/);
    assert.equal(await state.engine.handleSetupReply({ groupJid, senderJid: playerA, text: "1" }), true);
    assert.match(sentA.at(-1), /NUMBER OF QUESTIONS/);
    assert.match(sentB.at(-1), /ALL TOPICS/);
  } finally {
    state.engine.cancelGroupSetups(groupJid);
    await rm(state.directory, { recursive: true, force: true });
  }
});
