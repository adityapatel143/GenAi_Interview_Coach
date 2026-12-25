// Pure functions: no DOM and no network, so they run under `node --test`.

import { KINDS } from './camera-metrics.js';

const FILLERS = ['um+', 'uh+', 'erm+', 'hmm+', 'you know', 'i mean', 'basically', 'actually',
  'literally', 'sort of', 'kind of'];
const SIGNPOSTS = ['first', 'firstly', 'second', 'secondly', 'then', 'finally', 'because', 'therefore',
  'however', 'whereas', 'for example', 'for instance', 'as a result', 'in contrast', 'so that', 'overall'];

const MARKS = new RegExp(`\\b(?:(${FILLERS.join('|')})|(${SIGNPOSTS.join('|')}))\\b`, 'gi');

export const wordCount = (text) => (text.trim().match(/\S+/g) ?? []).length;

// Split text into segments: { text, kind: null | 'filler' | 'signpost' }.
export function markUp(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(MARKS)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), kind: null });
    out.push({ text: m[0], kind: m[1] ? 'filler' : 'signpost' });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), kind: null });
  return out;
}

export const fillerCount = (text) => markUp(text).filter((s) => s.kind === 'filler').length;

// The follow-up conversation: [{ question, answer }]. Interviews saved by an
// earlier version hold a single follow-up in separate fields.
export const turnsOf = (a) =>
  a.turns ?? (a.followUp ? [{ question: a.followUp, answer: a.followUpText ?? '' }] : []);

// Everything the person said to one question, follow-ups included.
export const fullAnswer = (a) =>
  [a.text ?? '', ...turnsOf(a).map((t) => t.answer)].filter(Boolean).join(' ');

// Words a minute, or null when there is too little speech to say.
export const pace = (words, seconds) =>
  (seconds >= 5 && words >= 5 ? Math.round((words / seconds) * 60) : null);

export function paceLabel(wpm) {
  if (wpm === null) return '';
  if (wpm < 110) return 'slow';
  if (wpm <= 170) return 'comfortable';
  return 'fast';
}

export function band(score) {
  if (score >= 8) return { key: 'strong', label: 'Strong' };
  if (score >= 6) return { key: 'good', label: 'Good' };
  if (score >= 4) return { key: 'fair', label: 'Getting there' };
  return { key: 'weak', label: 'Needs work' };
}

const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);

export const DIMENSIONS = [
  ['accuracy', 'Content'], ['depth', 'Depth'], ['structure', 'Structure'], ['clarity', 'Clarity'],
];

// Skipped questions score 0 overall, but are left out of the skill averages:
// silence says nothing about how clearly someone speaks.
export function summarise(session) {
  const items = session.questions.map((q, i) => ({ q, a: session.answers[i] ?? {} }));
  const scored = items.filter(({ a }) => a.result);
  const answered = scored.filter(({ a }) => !a.skipped);
  const dimensions = Object.fromEntries(DIMENSIONS.map(([key]) =>
    [key, mean(answered.map(({ a }) => a.result.dimensions[key]))]));
  return {
    score: mean(scored.map(({ a }) => a.result.score)),
    scored: scored.length,
    answered: answered.length,
    total: items.length,
    dimensions,
    fillers: answered.reduce((n, { a }) => n + fillerCount(fullAnswer(a)), 0),
  };
}

// Average score by topic across sessions, weakest first.
export function topicScores(sessions) {
  const byTopic = new Map();
  for (const s of sessions) {
    s.questions.forEach((q, i) => {
      const result = s.answers[i]?.result;
      if (!result) return;
      if (!byTopic.has(q.topic)) byTopic.set(q.topic, []);
      byTopic.get(q.topic).push(result.score);
    });
  }
  return [...byTopic]
    .map(([topic, scores]) => ({ topic, score: mean(scores), count: scores.length }))
    .sort((a, b) => a.score - b.score);
}

export const weakTopics = (sessions, limit = 3) =>
  topicScores(sessions).filter((t) => t.score < 7).slice(0, limit).map((t) => t.topic);

// Everything the PDF shows. The scores come from here, so the PDF always matches the page.
export function reportData(session, takeaway) {
  const s = summarise(session);
  const moment = (m) => `${Math.floor(m.at / 60)}:${String(m.at % 60).padStart(2, '0')} ${KINDS[m.kind]} for ${m.seconds} seconds`;
  return {
    date: new Date(session.startedAt).toLocaleDateString(undefined, { dateStyle: 'long' }),
    role: session.setup.jd?.trim().split('\n')[0].slice(0, 160) ?? '',
    level: { fresher: 'New graduate', beginner: '0-1 year', intermediate: '2-4 years', expert: '5+ years' }[session.setup.level] ?? session.setup.level,
    scoring: session.mode === 'ai' ? 'Scored by the AI coach' : 'Scored by practice-mode rules',
    answered: s.answered,
    total: s.total,
    score: s.scored ? s.score : null,
    band: s.scored ? band(s.score).label : '',
    takeaway,
    dimensions: s.answered ? DIMENSIONS.map(([key, label]) => ({ label, value: s.dimensions[key] })) : [],
    topics: topicScores([session]).map(({ topic, score }) => ({ label: topic, value: score })),
    questions: session.questions.map((q, i) => {
      const a = session.answers[i] ?? {};
      const r = a.result;
      const words = wordCount(fullAnswer(a));
      const fillers = fillerCount(fullAnswer(a));
      return {
        number: i + 1,
        question: q.question,
        topic: q.topic,
        status: a.skipped ? 'passed' : r ? 'scored' : a.notReached || !a.text ? 'not_reached' : 'not_scored',
        score: r?.score ?? 0,
        answer: a.text ?? '',
        turns: turnsOf(a).filter((t) => t.answer),
        facts: a.text ? [`${words} words`, a.wpm && `${a.wpm} words a minute`, `${fillers} ${fillers === 1 ? 'filler' : 'fillers'}`].filter(Boolean).join(', ') : '',
        feedback: a.skipped ? '' : r?.feedback ?? '',
        covered: r?.covered_points ?? [],
        missed: r?.missed_points ?? [],
        strengths: r?.strengths ?? [],
        improvements: r?.improvements ?? [],
        example: r?.model_answer ?? '',
        camera: (a.camera ?? []).filter((c) => c.report && !c.deleted).flatMap((c) => [
          c.report.facing !== null && `Facing the screen ${c.report.facing}% of the time`,
          ...c.report.notes, ...c.report.moments.map(moment),
          ...(c.comments ?? []).map((x) => `${x.topic}: ${x.note}`),
        ].filter(Boolean)),
      };
    }),
  };
}
