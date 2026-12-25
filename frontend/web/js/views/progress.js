import { band, summarise, topicScores, weakTopics } from '../analysis.js';
import { ask, h, toast } from '../dom.js';
import { icon, iconButton } from '../icons.js';
import { createSession } from '../session.js';
import { store } from '../store.js';
import { bars } from './feedback.js';

const day = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

// One series, so no legend: the heading names it. The list below is the table view.
function trend(points) {
  const W = 640, H = 200, L = 28, R = 40, T = 14, B = 26;
  const x = (i) => L + (i * (W - L - R)) / Math.max(1, points.length - 1);
  const y = (v) => T + ((10 - v) * (H - T - B)) / 10;
  const tip = h('div.tip', { hidden: true });
  const cross = h('line.cross', { y1: T, y2: H - B, visibility: 'hidden' });
  const last = points.length - 1;

  const svg = h('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Scores over ${points.length} interviews, from ${points[0].score.toFixed(1)} to ${points[last].score.toFixed(1)}` },
    [0, 5, 10].map((v) => [
      h('line.grid', { x1: L, x2: W - R, y1: y(v), y2: y(v) }),
      h('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, String(v))]),
    h('text', { x: x(0), y: H - 6 }, day(points[0].at)),
    h('text', { x: x(last), y: H - 6, 'text-anchor': 'end' }, day(points[last].at)),
    cross,
    h('path.line', { d: points.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.score)}`).join('') }),
    points.map((p, i) => h('circle.dot', { cx: x(i), cy: y(p.score), r: 5 })),
    h('text.end', { x: x(last) + 10, y: y(points[last].score) + 5 }, points[last].score.toFixed(1)));

  const box = h('div.trend', {
    onpointermove: (e) => {
      const area = svg.getBoundingClientRect();
      const at = ((e.clientX - area.left) / area.width) * W;
      const i = Math.max(0, Math.min(last, Math.round(((at - L) / (W - L - R)) * last)));
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
      tip.hidden = false;
      tip.textContent = `${day(points[i].at)}: ${points[i].score.toFixed(1)} out of 10`;
      tip.style.left = `${Math.min(80, Math.max(12, (x(i) / W) * 100))}%`;
    },
    onpointerleave: () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); },
  }, svg, tip);
  return box;
}

export function progressView(app) {
  const history = store.history();
  if (!history.length) {
    return { el: h('div.page', {}, h('h1', {}, 'Your progress'),
      h('p.lede', {}, 'Finish an interview and your scores, trends and weak topics will show up here.'),
      h('div.row', {}, iconButton('btn.gold.big', 'mic', 'Start your first interview', { onclick: () => app.go('setup') }))) };
  }

  const rows = history.map((session) => ({ session, ...summarise(session) }));
  const points = rows.filter((r) => r.scored).map((r) => ({ at: r.session.startedAt, score: r.score })).reverse();
  const topics = topicScores(history);
  const weak = weakTopics(history);
  const answered = rows.reduce((n, r) => n + r.answered, 0);
  const best = Math.max(0, ...points.map((p) => p.score));

  const drill = async (event) => {
    event.currentTarget.disabled = true;
    const button = event.currentTarget;
    try {
      const avoid = history.slice(0, 3).flatMap((s) => s.questions.map((q) => q.question)).slice(0, 40);
      const session = await createSession({ ...history[0].setup, type: 'mixed' }, app.config.mode, { focus: weak, avoid });
      app.go('interview', { session });
    } catch (error) { toast(error.message); button.disabled = false; }
  };

  const stat = (name, value, label) => h('div', {}, h('i.tile-icon', {}, icon(name)), h('b', {}, value), h('span', {}, label));
  return {
    el: h('div.page', {},
      h('h1', {}, 'Your progress'),
      h('div.stats', {},
        stat('mic', String(history.length), history.length === 1 ? 'interview' : 'interviews'),
        stat('message-circle', String(answered), answered === 1 ? 'answer' : 'answers'),
        stat('trophy', best.toFixed(1), 'best score')),
      points.length > 1 && h('section.card', {}, h('h2', {}, icon('chart-line'), 'Score by interview'), trend(points)),
      h('section.card', {}, h('h2', {}, icon('target'), 'Topics, weakest first'),
        bars(topics.map((t) => [t.topic, t.score, `${t.count} asked`])),
        weak.length > 0 && h('div.row', {}, iconButton('btn.primary', 'sparkles', `Practise ${weak.join(', ')}`, { onclick: drill }))),
      h('section.card', {}, h('h2', {}, icon('clock'), 'Past interviews'),
        h('ul.past', {}, rows.map((r) => h('li', {}, h('button', { type: 'button', onclick: () => app.go('results', { session: r.session }) },
          h('span', {}, h('b', {}, day(r.session.startedAt)), r.session.setup.jd.slice(0, 90)),
          h('span', { class: `badge ${r.scored ? band(r.score).key : 'skipped'}` }, r.scored ? r.score.toFixed(1) : '–'), icon('arrow-right', 'go')))))),
      h('p.note', {}, 'Your history is stored only in this browser. ',
        h('button.link', {
          type: 'button', onclick: async () => {
            if (await ask('Delete your history?', 'All past interviews and scores in this browser will be removed. This cannot be undone.', 'Delete history')) { store.clearHistory(); app.go('progress'); }
          },
        }, 'Delete history'))),
  };
}
