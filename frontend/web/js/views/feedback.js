// Feedback for one answer. Used after each question and in the final report.

import { h } from '../dom.js';
import { icon } from '../icons.js';
import { cameraReview } from './camera-review.js';
import { DIMENSIONS, band, fillerCount, fullAnswer, markUp, paceLabel, turnsOf, wordCount } from '../analysis.js';

export function ring(score, { digits = 0, outOf = 10, label } = {}) {
  const r = 34;
  const length = 2 * Math.PI * r;
  const level = band((score * 10) / outOf);
  return h('div', { class: `ring ${level.key}`, role: 'img', 'aria-label': `Score ${score.toFixed(digits)} out of ${outOf}, ${label ?? level.label}` },
    h('svg', { viewBox: '0 0 80 80' },
      h('circle.track', { cx: 40, cy: 40, r }),
      h('circle.fill', { cx: 40, cy: 40, r, 'stroke-dasharray': `${(length * score) / outOf} ${length}` })),
    h('strong', {}, score.toFixed(digits)));
}

export function bars(rows) {
  return h('dl.bars', {}, rows.map(([label, value, note]) => h('div', { title: `${label}: ${value.toFixed(1)} out of 10` },
    h('dt', {}, label, note && h('small', {}, note)),
    h('dd', {}, h('span.bar', { style: { '--w': `${value * 10}%` } }), h('b', {}, value.toFixed(value % 1 ? 1 : 0))))));
}

const list = (name, title, items, cls = '') => items.length > 0 &&
  h('div', { class: `points ${cls}` }, h('h3', {}, icon(name), title), h('ul', {}, items.map((x) => h('li', {}, x))));

function transcript(a) {
  const has = (kind) => markUp(fullAnswer(a)).some((s) => s.kind === kind);
  const marked = (text) => h('p', {}, markUp(text).map((s) => (s.kind ? h(`mark.${s.kind}`, {}, s.text) : s.text)));
  return h('div.transcript', {},
    h('h3', {}, icon('message-circle'), 'Your answer'),
    marked(a.text),
    turnsOf(a).filter((t) => t.answer).map((t) => [h('h3', {}, t.question), marked(t.answer)]),
    (has('filler') || has('signpost')) && h('p.legend', {},
      has('signpost') && h('span', {}, h('mark.signpost', {}, 'linking words'), ' help the listener'),
      has('filler') && h('span', {}, h('mark.filler', {}, 'fillers'), ' are worth pausing instead')));
}

export function feedbackBody(q, a, options) {
  const r = a.result;
  const answer = fullAnswer(a);
  const words = wordCount(answer);
  const fillers = fillerCount(answer);
  const checked = r.covered_points.length + r.missed_points.length > 0;

  return h('div.feedback', {},
    !a.skipped && h('div.verdict', {},
      ring(r.score),
      h('div', {},
        h('h2', {}, band(r.score).label),
        h('p', {}, r.feedback),
        a.attempts.length > 1 && h('p.attempts', {}, `Your attempts: ${a.attempts.join(' → ')}`))),
    h('div.two', {},
      !a.skipped && h('div', {},
        bars(DIMENSIONS.map(([key, label]) => [label, r.dimensions[key]])),
        h('p.facts', {}, [
          `${words} words`,
          a.wpm && `${a.wpm} words a minute (${paceLabel(a.wpm)})`,
          `${fillers} ${fillers === 1 ? 'filler' : 'fillers'}`,
          a.hintsUsed > 0 && `${a.hintsUsed} ${a.hintsUsed === 1 ? 'hint' : 'hints'} used`,
        ].filter(Boolean).join(' · '))),
      checked && h('div', {},
        list('check', 'Covered', r.covered_points, 'yes'),
        list('circle-alert', a.skipped ? 'A good answer includes' : 'Missed', r.missed_points, 'no'))),
    h('div.two', {}, list('trophy', 'What worked', r.strengths), list('lightbulb', 'Improve next', r.improvements)),
    !a.skipped && transcript(a),
    cameraReview(q.question, a, options),
    r.model_answer && h('details.model', {}, h('summary', {}, icon('sparkles'), 'See an example answer'), h('p', {}, r.model_answer)));
}
