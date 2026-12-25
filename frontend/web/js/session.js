// The interview itself: creating it, and scoring answers in the background.

import { api } from './api.js';
import { dropAllClips } from './clips.js';
import { fillerCount, fullAnswer, pace, turnsOf } from './analysis.js';
import { store } from './store.js';

const listeners = new Set();
export const onScored = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

export function save(session) {
  // A finished interview belongs to history; one in progress can be resumed.
  if (session.finishedAt) {
    store.saveToHistory(session);
    if (store.current()?.id === session.id) store.clearCurrent();
  } else {
    store.saveCurrent(session);
  }
}

function build(setup, questions, mode) {
  dropAllClips(); // videos from the last interview
  return {
    id: crypto.randomUUID?.() ?? String(Date.now()),
    startedAt: Date.now(), finishedAt: null, mode, setup, questions, answers: {}, current: 0,
  };
}

export async function createSession(setup, mode, { focus = [], avoid = [] } = {}) {
  const { questions } = await api.questions({
    jd: setup.jd, background: setup.background, level: setup.level, num_questions: setup.count,
    interview_type: setup.type, focus_topics: focus, avoid,
  });
  const session = build(setup, questions, mode);
  save(session);
  return session;
}

export function repeatSession(old) {
  const session = build(old.setup, old.questions, old.mode);
  save(session);
  return session;
}

export function answerOf(session, i) {
  session.answers[i] ??= { draft: '', seconds: 0, attempts: [], hintsUsed: 0 };
  return session.answers[i];
}

export function skip(session, i) {
  const a = answerOf(session, i);
  Object.assign(a, {
    skipped: true, text: '', turns: [], camera: [], error: null,
    result: {
      score: 0, feedback: 'You passed on this one.', strengths: [], improvements: [],
      dimensions: { accuracy: 0, depth: 0, structure: 0, clarity: 0 },
      covered_points: [], missed_points: session.questions[i].key_points, model_answer: '',
    },
  });
  save(session);
}

export function discard(session) {
  if (store.current()?.id === session.id) store.clearCurrent();
}

const running = new Map();
export const isScoring = (session, i) => running.has(`${session.id}:${i}`);

export async function score(session, i) {
  const key = `${session.id}:${i}`;
  if (running.has(key)) return;
  const q = session.questions[i];
  const a = answerOf(session, i);
  a.result = null;
  a.error = null;
  a.skipped = false;
  a.notReached = false;
  a.turns = turnsOf(a).filter((t) => t.answer); // drop a question left unanswered
  a.wpm = pace(a.spokenWords ?? 0, a.seconds);
  running.set(key, true);
  save(session);
  try {
    const result = await api.evaluate({
      question: q.question, answer: a.text, level: session.setup.level, jd_context: session.setup.jd,
      key_points: q.key_points, turns: a.turns,
      delivery: {
        fillers: fillerCount(fullAnswer(a)),
        wpm: a.wpm,
      },
    });
    a.result = result;
    a.attempts.push(result.score);
  } catch (error) {
    a.error = error.message;
  } finally {
    running.delete(key);
    save(session);
    listeners.forEach((fn) => fn(session, i));
  }
}

// Questions never answered or skipped are left out of the score, for people who stop early.
export function finish(session) {
  session.questions.forEach((_, i) => {
    const a = answerOf(session, i);
    if (!a.text && !a.skipped) a.notReached = true;
  });
  session.finishedAt ??= Date.now();
  save(session);
}
