// Pure functions: no DOM and no network, so they run under `node --test`.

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

export function toMarkdown(session) {
  const s = summarise(session);
  const lines = [
    '# Interview practice report', '',
    `- Date: ${new Date(session.startedAt).toLocaleString()}`,
    `- Level: ${session.setup.level}`,
    `- Overall: ${s.score.toFixed(1)} / 10 (${band(s.score).label})`,
    `- Scoring: ${session.mode === 'ai' ? 'AI coach' : 'practice mode, rule-based'}`, '',
  ];
  session.questions.forEach((q, i) => {
    const a = session.answers[i] ?? {};
    lines.push(`## ${i + 1}. ${q.question}`, '');
    if (!a.result) { lines.push('_Not scored._', ''); return; }
    lines.push(`**Score:** ${a.result.score} / 10`, '');
    lines.push(a.skipped ? '_Skipped._' : `**Your answer:** ${a.text}`, '');
    for (const t of turnsOf(a)) if (t.answer) lines.push(`**Follow-up:** ${t.question}`, '', t.answer, '');
    lines.push(`**Feedback:** ${a.result.feedback}`, '');
    for (const [title, list] of [['Strengths', a.result.strengths], ['To improve', a.result.improvements]]) {
      if (list.length) lines.push(`**${title}**`, '', ...list.map((x) => `- ${x}`), '');
    }
    if (a.result.model_answer) lines.push(`**Example answer:** ${a.result.model_answer}`, '');
  });
  return lines.join('\n');
}
