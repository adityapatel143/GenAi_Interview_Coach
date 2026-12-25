import { DIMENSIONS, band, reportData, summarise, topicScores, weakTopics } from '../analysis.js';
import { api } from '../api.js';
import { h, toast } from '../dom.js';
import { aiTag, icon, iconButton, setLabel } from '../icons.js';
import { createSession, isScoring, onScored, repeatSession, save, score } from '../session.js';
import { bars, feedbackBody, ring } from './feedback.js';

export function resultsView(app, { session }) {
  const el = h('div.page');
  const opened = new Set();

  function render() {
    const s = summarise(session);
    const waiting = session.questions.filter((_, i) => isScoring(session, i)).length;
    const failed = session.questions.filter((_, i) => session.answers[i]?.error).length;
    const topics = topicScores([session]);
    const weak = weakTopics([session]);

    el.replaceChildren(...[
      h('div.title-row', {}, h('div', {}, session.mode === 'ai' && aiTag('AI feedback'), h('h1', {}, 'Your report')),
        iconButton('btn.gold', 'download', waiting ? 'PDF ready soon…' : 'Download PDF report', { onclick: download, disabled: waiting > 0 })),
      h('p.lede', {}, `${new Date(session.startedAt).toLocaleDateString(undefined, { dateStyle: 'long' })}. ${s.answered} of ${s.total} questions answered${session.mode === 'practice' ? ', scored by practice-mode rules' : ''}.`),
      waiting > 0 && h('p.thinking', { role: 'status' }, `Reviewing ${waiting} more ${waiting === 1 ? 'answer' : 'answers'}…`),
      failed > 0 && h('div.banner', {},
        h('span', {}, `${failed} ${failed === 1 ? 'answer was' : 'answers were'} not scored and ${failed === 1 ? 'is' : 'are'} left out of the total.`),
        h('button.btn', { type: 'button', onclick: () => { session.questions.forEach((_, i) => { if (session.answers[i]?.error) score(session, i); }); render(); } }, 'Score again')),
      s.scored > 0 && h('section.summary.card', {},
        h('div.verdict', {}, ring(s.score, { digits: 1 }), h('div', {}, h('h2', {}, band(s.score).label), h('p', {}, takeaway(s, topics)))),
        h('div.two', {},
          s.answered > 0 && h('div', {}, h('h3', {}, 'How you answered'), bars(DIMENSIONS.map(([key, label]) => [label, s.dimensions[key]]))),
          h('div', {}, h('h3', {}, 'By topic'), bars(topics.map((t) => [t.topic, t.score]))))),
      h('div.row', {},
        weak.length > 0 && iconButton('btn.primary', 'target', `Practise ${weak[0]}${weak.length > 1 ? ` and ${weak.length - 1} more` : ''}`, { onclick: (e) => again(e, weak) }),
        iconButton('btn', 'plus', 'Same role, new questions', { onclick: (e) => again(e) }),
        iconButton('btn', 'rotate-ccw', 'Repeat these questions', { onclick: () => app.go('interview', { session: repeatSession(session) }) })),
      h('h2.section', {}, 'Question by question'),
      ...session.questions.map(item),
    ].filter(Boolean));
  }

  function item(q, i) {
    const a = session.answers[i] ?? {};
    const badge = a.result
      ? h('span', { class: `badge ${a.skipped ? 'skipped' : band(a.result.score).key}` }, a.skipped ? 'Passed' : `${a.result.score} / 10`)
      : h('span.badge.skipped', {}, a.notReached ? 'Not reached' : a.error ? 'Not scored' : 'Reviewing…');
    const box = h('details.item', { open: opened.has(i), ontoggle: () => (box.open ? opened.add(i) : opened.delete(i)) },
      h('summary', {}, h('i.num', {}, `${i + 1}`), h('span', {}, h('small', {}, q.topic), q.question), badge, icon('arrow-right', 'chev')),
      a.result ? feedbackBody(q, a, { config: app.config, save: () => save(session) }) : h('p', {}, a.notReached ? 'You finished before this question, so it does not count.' : a.error ?? 'Your feedback will appear here.'),
      h('div.row', {}, iconButton('btn', 'mic', a.skipped || a.notReached ? 'Answer it now' : 'Try this one again', {
        onclick: () => { session.current = i; app.go('interview', { session, retry: true }); },
      })));
    return box;
  }

  function takeaway(s, topics) {
    if (!s.answered) return 'You passed on every question. Try one, even with a rough answer.';
    const ranked = DIMENSIONS.map(([key, label]) => [label.toLowerCase(), s.dimensions[key]]).sort((x, y) => y[1] - x[1]);
    const best = ranked[0];
    const worst = ranked.at(-1);
    const parts = [best[1] - worst[1] < 1
      ? 'Your answers were even across the board.'
      : `Your strongest side was ${best[0]}. Work on ${worst[0]} next.`];
    if (topics.length > 1 && topics[0].score < 7) parts.push(`${topics[0].topic} needs the most practice.`);
    if (s.fillers >= 5) parts.push(`You used ${s.fillers} filler words; try a silent pause.`);
    return parts.join(' ');
  }

  async function again(event, focus = []) {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const next = await createSession(session.setup, app.config.mode, { focus, avoid: session.questions.map((q) => q.question) });
      app.go('interview', { session: next });
    } catch (error) {
      toast(error.message);
      button.disabled = false;
    }
  }

  async function download(event) {
    const button = event.currentTarget;
    button.disabled = true;
    setLabel(button, 'Preparing PDF…');
    try {
      const file = await api.reportPdf(reportData(session, takeaway(summarise(session), topicScores([session]))));
      const url = URL.createObjectURL(file);
      const day = new Date(session.startedAt).toLocaleDateString('en-CA'); // 2026-12-25, in local time
      h('a', { href: url, download: `interview-report-${day}.pdf` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (error) { toast(error.message); }
    button.disabled = false;
    setLabel(button, 'Download PDF report');
  }

  // Answers whose scoring was cut off by a reload.
  session.questions.forEach((_, i) => {
    const a = session.answers[i];
    if (a?.text && !a.result && !a.error) score(session, i);
  });
  const unsubscribe = onScored((s) => { if (s === session) render(); });
  render();
  return { el, destroy: unsubscribe };
}
