// Compares the resume with the job: a fit score, the gaps, and edits to apply.

import { api } from '../api.js';
import { h, toast } from '../dom.js';
import { aiTag, icon, iconButton, setLabel } from '../icons.js';
import { blanks, isReady, rebuild } from '../edits.js';
import { store } from '../store.js';
import { ring } from './feedback.js';

const STATUS = [
  ['missing', 'Not in your resume'], ['partial', 'Partly shown'], ['shown', 'Shown'],
];
const ACTIONS = {
  modify: { tag: 'Change', button: 'Replace in resume', icon: 'pencil' },
  add: { tag: 'Add', button: 'Add to resume', icon: 'plus' },
  remove: { tag: 'Remove', button: 'Remove from resume', icon: 'minus' },
};
const LABEL = 'Score my resume and suggest edits';

const fitLabel = (score) =>
  (score >= 80 ? 'Strong fit' : score >= 60 ? 'Good fit' : score >= 40 ? 'Partial fit' : 'Weak fit');

// `setText` writes to the resume box; `showText` brings it into view.
export function matchPanel({ setup, mode, isBusy, setText, showText, practise }) {
  const panel = h('section.match', { hidden: true });
  const button = iconButton('btn.gold.big', 'sparkles', LABEL, { onclick: check });
  let latest = 0; // ignores replies about text that has since changed
  let reviewing = false;

  const save = () => store.saveSetup(setup);

  async function check() {
    if (isBusy()) { toast('Still reading your resume. One moment.'); return; }
    if (!setup.jd.trim()) { toast('Paste a job description first.'); return; }
    if (!setup.background.trim()) { toast('Upload or paste your resume first.'); return; }
    const mine = ++latest;
    const before = setup.match?.score;
    const text = setup.background;
    const body = { jd: setup.jd, background: text };
    button.disabled = true;
    setLabel(button, 'Reading your resume and the job…');
    reviewing = true;
    delete setup.review;
    if (setup.match) show();

    const matching = api.match(body).then((match) => {
      if (mine !== latest) return;
      setup.match = { ...match, before, stale: false };
      save();
      show();
      panel.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    });
    const suggesting = api.review(body).then(({ suggestions }) => {
      if (mine !== latest) return;
      setup.review = { base: text, edits: suggestions.map((s) => ({ ...s, text: s.replacement, state: 'open' })) };
    }).catch((error) => {
      if (mine === latest) setup.review = { base: text, edits: [], error: error.message };
    });

    try { await matching; } catch (error) { if (mine === latest) toast(error.message); }
    await suggesting;
    if (mine !== latest) return;
    reviewing = false;
    ready();
    save();
    show();
  }

  function ready() {
    button.disabled = false;
    setLabel(button, LABEL);
  }

  // The job or the whole resume changed, so nothing here applies any more.
  function reset() {
    latest += 1;
    reviewing = false;
    ready();
    delete setup.match;
    delete setup.review;
    show();
  }

  // The person typed in the resume. Keep the suggestions, but build on their version.
  function edited() {
    if (reviewing) { reset(); return; }
    if (setup.match) setup.match.stale = true;
    if (setup.review) {
      setup.review.base = setup.background;
      for (const e of setup.review.edits) if (e.state === 'applied') e.state = 'locked';
    }
    show();
  }

  // --- applying edits ---------------------------------------------------------

  function change(edits, state) {
    const { review } = setup;
    const old = edits.map((e) => e.state);
    edits.forEach((e) => { e.state = state; });
    const text = rebuild(review.base, review.edits);
    if (text === null) {
      edits.forEach((e, i) => { e.state = old[i]; });
      return false;
    }
    setText(text);
    setup.match.stale = true;
    save();
    show();
    return true;
  }

  function apply(edit) {
    if (edit.action !== 'remove' && !edit.text.trim()) { toast('Write the new text first.'); return; }
    if (!change([edit], 'applied')) { toast('That line has changed since the check. Edit it by hand, or check again.'); return; }
    toast(blanks(edit.text).length ? 'Done. Fill in the [blanks] before you send it.' : 'Done. Your resume text is updated.');
  }

  function applyReady() {
    let done = 0;
    for (const edit of setup.review.edits.filter(isReady)) if (change([edit], 'applied')) done += 1;
    toast(`${done} ${done === 1 ? 'edit' : 'edits'} applied.`);
  }

  function card(edit) {
    const { tag, button: label, icon: mark } = ACTIONS[edit.action];
    const applied = edit.state !== 'open';
    const hint = h('p.hint');
    const describe = () => {
      const missing = blanks(edit.text);
      hint.textContent = [
        edit.verify && (edit.action === 'add'
          ? 'Add this only if it is true for you.'
          : 'This says more than your resume does. Use it only if it is true.'),
        missing.length > 0 && `Fill in ${missing.join(', ')}.`,
      ].filter(Boolean).join(' ');
    };
    describe();
    const text = edit.action !== 'remove' && h('textarea', {
      rows: Math.min(6, Math.ceil(edit.text.length / 75) + 1), value: edit.text, readonly: applied,
      'aria-label': `${tag}: new text`, oninput: () => { edit.text = text.value; describe(); save(); },
    });
    return h('li', { class: `edit ${edit.action}${applied ? ' applied' : ''}` },
      h('p.why', {}, h('b', {}, icon(mark), tag), ` ${edit.reason}`),
      edit.original && h('del', {}, edit.original),
      text,
      !applied && hint.textContent !== '' && hint,
      h('div.row', {}, applied
        ? [h('span.applied-tag', {}, icon('check'), 'In your resume text'),
          edit.state === 'applied' && h('button.link', {
            type: 'button', onclick: () => { if (!change([edit], 'open')) toast('This can no longer be undone here.'); },
          }, 'Undo')]
        : h('button.btn', { type: 'button', onclick: () => apply(edit) }, label)));
  }

  function suggestions() {
    const { review } = setup;
    if (reviewing) return h('p.thinking', { role: 'status' }, 'Writing suggestions for your resume…');
    if (!review) return null;
    if (review.error) return h('div.banner', {}, h('span', {}, `Suggestions did not load. ${review.error}`), h('button.btn', { type: 'button', onclick: check }, 'Try again'));
    if (!review.edits.length) return h('p', {}, 'No edits to suggest. Your resume already reads well for this job.');
    const ready = review.edits.filter(isReady).length;
    return h('div', {},
      h('h2', {}, 'Improve your resume for this job ', mode === 'ai' && aiTag('AI suggestions')),
      h('p.note', {}, 'Edit any suggestion before you apply it. Never add something you cannot talk about in the interview.'),
      ready > 1 && h('div.row', {}, iconButton('btn.primary', 'list-checks', `Apply ${ready} ready edits`, { onclick: applyReady }),
        h('span.note', {}, 'Leaves out edits with blanks or new skills, so you can check those.')),
      h('ul.edits', {}, review.edits.map(card)),
      review.edits.some((e) => e.state !== 'open') && h('div.row', {},
        iconButton('btn.primary', 'download', 'Download as Word', { onclick: download }),
        iconButton('btn', 'copy', 'Copy text', { onclick: copy }),
        iconButton('btn', 'eye', 'See resume text', { onclick: showText })),
      review.edits.some((e) => e.state !== 'open') && h('p.note', {}, 'The Word file has a plain layout. Add your email and phone number back, because they were removed when you uploaded.'));
  }

  const warnBlanks = () => {
    const n = blanks(setup.background).length;
    if (n) toast(`${n} [${n === 1 ? 'blank' : 'blanks'}] still to fill in before you send it.`);
    return n;
  };

  async function download() {
    try {
      const url = URL.createObjectURL(await api.resumeDocx(setup.background));
      h('a', { href: url, download: 'resume-improved.docx' }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      warnBlanks();
    } catch (error) { toast(error.message); }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(setup.background);
      if (!warnBlanks()) toast('Resume text copied.');
    } catch { toast('Could not copy. Use See resume text and copy it from there.'); }
  }

  // --- the panel ----------------------------------------------------------------

  function score(m) {
    if (typeof m.score !== 'number') return h('div', {}, h('h2', {}, 'Nothing to score yet'), h('p', {}, m.summary));
    const shown = m.requirements.filter((r) => r.status === 'shown').length;
    const moved = typeof m.before === 'number' && m.before !== m.score;
    return h('div.verdict', {}, ring(m.score, { outOf: 100, label: fitLabel(m.score) }),
      h('div', {},
        h('h2', {}, `${fitLabel(m.score)}: ${m.score} out of 100`),
        h('p', {}, m.summary),
        h('p.facts', {}, `Shows ${shown} of ${m.requirements.length} requirements. Must-haves count double, and partly shown counts half.`),
        blanks(setup.background).length > 0 && h('p.facts', {}, 'Lines with unfilled [blanks] are not counted until you complete them.'),
        moved && h('p.attempts', {}, `Fit score: ${m.before} → ${m.score}`),
        m.stale && h('p', {}, 'Your resume has changed since this score. ',
          h('button.link', { type: 'button', onclick: check }, 'Check again'))));
  }

  function show() {
    const m = setup.match;
    panel.hidden = !m;
    if (!m) { panel.replaceChildren(); return; }
    const of = (status) => m.requirements.filter((r) => r.status === status);
    panel.replaceChildren(...[
      score(m),
      h('div.match-cols', {}, STATUS.filter(([key]) => of(key).length).map(([key, title]) =>
        h('div', {}, h('h3', {}, title), h('ul', { class: `reqs ${key}` }, of(key).map((r) =>
          h('li', {}, h('b', {}, r.skill), r.importance === 'nice' && h('i', {}, ' nice to have'), r.note && h('span', {}, r.note))))))),
      suggestions(),
      m.likely_questions.length > 0 && h('div', {},
        h('h2', {}, 'Be ready for'), h('ul.likely', {}, m.likely_questions.map((x) => h('li', {}, x)))),
      m.focus.length > 0 && h('div.row', {},
        iconButton('btn.primary', 'mic', 'Practise the gaps', { onclick: () => practise(m.focus) })),
      h('p.note', {}, mode === 'ai'
        ? 'This is an AI reading of how your resume matches this post. It can miss things, and it does not predict whether you will get the job.'
        : 'Practice mode looks for skill names and uses general resume rules. It cannot judge how much experience you have.'),
    ].filter(Boolean));
  }

  show();
  return { panel, button, reset, edited };
}
