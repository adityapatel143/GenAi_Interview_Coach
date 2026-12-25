// Run with: node --test tests/*.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { band, fillerCount, fullAnswer, markUp, pace, reportData, summarise, topicScores, turnsOf, weakTopics, wordCount }
  from '../frontend/web/js/analysis.js';

const result = (score) => ({
  score, feedback: 'f', strengths: [], improvements: ['i'], covered_points: [], missed_points: [], model_answer: 'm',
  dimensions: { accuracy: score, depth: score, structure: score, clarity: score },
});
const session = {
  startedAt: 0, mode: 'practice', setup: { level: 'expert' },
  questions: [{ question: 'A?', topic: 'SQL' }, { question: 'B?', topic: 'Python' }, { question: 'C?', topic: 'SQL' }],
  answers: { 0: { text: 'Um, because', result: result(4) }, 1: { text: 'x', result: result(8) }, 2: { skipped: true, text: '', result: result(0) } },
};

test('marks fillers and linking words without changing the text', () => {
  const text = 'Um, first I basically looked, because the umbrella actual-ly broke. You know?';
  const parts = markUp(text);
  assert.equal(parts.map((p) => p.text).join(''), text);
  assert.deepEqual(parts.filter((p) => p.kind === 'filler').map((p) => p.text), ['Um', 'basically', 'You know']);
  assert.deepEqual(parts.filter((p) => p.kind === 'signpost').map((p) => p.text), ['first', 'because']);
  assert.equal(fillerCount(''), 0);
});

test('counts words and pace', () => {
  assert.equal(wordCount('  two  words '), 2);
  assert.equal(wordCount(''), 0);
  assert.equal(pace(130, 60), 130);
  assert.equal(pace(50, 0), null);
});

test('skips count towards the score but not the skill averages', () => {
  const s = summarise(session);
  assert.equal(s.score, 4);
  assert.equal(s.answered, 2);
  assert.equal(s.dimensions.clarity, 6);
  assert.equal(s.fillers, 1);
});

test('finds weak topics, weakest first', () => {
  assert.deepEqual(topicScores([session]).map((t) => [t.topic, t.score, t.count]), [['SQL', 2, 2], ['Python', 8, 1]]);
  assert.deepEqual(weakTopics([session]), ['SQL']);
});

test('conversations are included, and interviews saved by the old version still work', () => {
  const now = { text: 'main', turns: [{ question: 'Q1', answer: 'um one' }, { question: 'Q2', answer: '' }] };
  const old = { text: 'main', followUp: 'Q1', followUpText: 'um one' };
  assert.equal(fullAnswer(now), 'main um one');
  assert.equal(fullAnswer(old), 'main um one');
  assert.deepEqual(turnsOf({ text: 'x' }), []);
  for (const a of [now, old]) {
    const s = { ...session, questions: [session.questions[0]], answers: { 0: { ...a, result: result(5) } } };
    assert.equal(summarise(s).fillers, 1);
    assert.deepEqual(reportData(s, '').questions[0].turns, [{ question: 'Q1', answer: 'um one' }]);
  }
});

test('questions not reached do not lower the score', () => {
  const early = { ...session, answers: { 0: { text: 'x', result: result(8) }, 1: { notReached: true, text: '' } } };
  const s = summarise(early);
  assert.deepEqual([s.score, s.answered, s.total], [8, 1, 3]);
  assert.deepEqual(topicScores([early]).map((t) => t.topic), ['SQL']);
  assert.deepEqual(reportData(early, '').questions.map((q) => q.status), ['scored', 'not_reached', 'not_reached']);
});

test('band edges', () => {
  assert.deepEqual([8, 7.9, 6, 4, 3.9].map((x) => band(x).key), ['strong', 'good', 'good', 'fair', 'weak']);
});

test('prepares the PDF report with the same numbers as the page', () => {
  const data = reportData({ ...session, setup: { level: 'expert', jd: '\nPython developer\nmore' } }, 'Well done.');
  assert.equal(data.score, summarise(session).score);
  assert.equal(data.role, 'Python developer');
  assert.deepEqual(data.questions.map((q) => q.status), ['scored', 'scored', 'passed']);
  assert.equal(data.questions[0].facts, '2 words, 1 filler');
});

test('camera notes are included unless the video was deleted', () => {
  const report = { facing: 72, notes: ['Dark.'], moments: [{ kind: 'gone', at: 65, seconds: 2 }] };
  const s = { ...session, answers: { 0: { text: 'x', result: result(5), camera: [{ report }, { report, deleted: true }, { report: null }] } } };
  assert.deepEqual(reportData(s, '').questions[0].camera, ['Facing the screen 72% of the time', 'Dark.', '1:05 Face out of view for 2 seconds']);
});
