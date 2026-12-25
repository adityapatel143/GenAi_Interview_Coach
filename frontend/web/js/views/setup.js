// Setting up an interview in three short steps.

import { h, toast } from '../dom.js';
import { canFilm } from '../camera.js';
import { aiTag, icon, iconButton, setLabel } from '../icons.js';
import { canSpeak } from '../speech.js';
import { store } from '../store.js';
import { choice, jobField, launch, loadSetup, resumeField, voicePicker } from './fields.js';

const STEPS = [
  ['briefcase', 'The job'], ['list-checks', 'The interview'], ['user', 'Your interviewer'],
];
const KINDS = { mixed: 'mixed', technical: 'technical', behavioural: 'behavioural', system_design: 'system design' };

export function setupView(app) {
  const setup = loadSetup();
  const ai = app.config.mode === 'ai';
  const resumable = store.current();
  const outdated = () => { delete setup.match; delete setup.review; }; // the resume page checks again
  const job = jobField(setup, outdated);
  const resume = resumeField(setup, app.config, { changed: outdated, typed: () => { if (setup.match) setup.match.stale = true; } });
  const voices = app.config.tts && canSpeak ? voicePicker() : null;
  let step = 0;

  const count = h('output', { for: 'count' }, String(setup.count));
  const pick = (name, label, key, options) => choice(setup, name, label, key, options, describe);

  const panels = [
    h('section.panel', {},
      h('h2', { tabindex: -1 }, 'Which job are you preparing for?'),
      job.box, resume.box,
      h('p.tip-line', {}, aiTag(), ai ? 'The AI writes questions about this job and your own projects.' : 'Switch the AI on to have questions written for this job and your projects.')),
    h('section.panel', {},
      h('h2', { tabindex: -1 }, 'What kind of interview?'),
      pick('graduation-cap', 'Your experience', 'level', { fresher: 'Student or new graduate', beginner: '0–1 year', intermediate: '2–4 years', expert: '5+ years' }),
      pick('list-checks', 'Questions', 'type', {
        mixed: ['layers', 'Mixed', 'A bit of everything'], technical: ['code', 'Technical', 'Skills and concepts'],
        behavioural: ['users', 'Behavioural', 'Teamwork and stories'], system_design: ['target', 'System design', 'How you would build it'],
      }),
      h('div.choice', {},
        h('label.legend', { for: 'count' }, icon('layers'), 'Number of questions ', count),
        h('input', {
          type: 'range', id: 'count', min: 1, max: 10, value: setup.count,
          oninput: (e) => { setup.count = Number(e.target.value); count.textContent = e.target.value; describe(); },
        })),
      pick('clock', 'Time for each answer', 'minutes', { 0: 'No limit', 1: '1 min', 2: '2 min', 3: '3 min', 5: '5 min' }),
      pick('message-circle', 'Follow-up questions', 'followUps', { 0: 'Off', 1: 'One', 3: 'Up to three, like a conversation' })),
    h('section.panel', {},
      h('h2', { tabindex: -1 }, 'Meet your interviewer'),
      voices?.box,
      ai && pick('message-circle', 'How should they behave?', 'style', { friendly: 'Friendly', neutral: 'Neutral', tough: 'Tough' }),
      canFilm && h('div', {},
        pick('video', 'Record yourself on camera', 'camera', { off: 'Off', on: 'On, so I can review myself' }),
        h('p.note.under', {}, 'Video stays in this browser and is deleted when you close the page.')),
      h('div.recap')),
  ];
  const recap = panels[2].querySelector('.recap');

  const back = iconButton('btn.quiet', 'arrow-left', 'Back', { onclick: () => move(step - 1) });
  const next = h('button.btn.primary.big', { type: 'submit' }, h('span', {}, 'Next'), icon('arrow-right'));
  const start = h('button.btn.gold.big', { type: 'submit' }, icon('mic'), h('span', {}, 'Start interview'));
  const marks = h('ol.stepper', {}, STEPS.map(([name, label], i) => h('li', {},
    h('button', { type: 'button', onclick: () => move(i) }, h('i', {}, icon(name)), h('span', {}, label)))));

  function describe() {
    const time = setup.minutes ? `${setup.minutes} min for each answer, then it is sent for you` : 'No time limit';
    recap.replaceChildren(...[
      ['list-checks', `${setup.count} ${KINDS[setup.type]} ${setup.count === 1 ? 'question' : 'questions'}`],
      ['clock', time],
      ['award', 'Your report comes at the end. You can submit and quit early.'],
    ].map(([name, text]) => h('p', {}, icon(name), text)));
  }

  function show() {
    panels.forEach((panel, i) => { panel.hidden = i !== step; });
    [...marks.children].forEach((li, i) => {
      li.className = i < step ? 'done' : i === step ? 'now' : '';
      li.firstChild.toggleAttribute('aria-current', i === step);
    });
    back.hidden = step === 0;
    next.hidden = step === panels.length - 1;
    start.hidden = !next.hidden;
  }

  function move(to) {
    if (to > 0 && !setup.jd.trim()) {
      toast('Paste a job description or pick an example first.');
      step = 0; show(); job.input.focus();
      return;
    }
    voices?.quiet();
    step = to;
    show();
    window.scrollTo(0, 0);
    panels[step].querySelector('h2').focus({ preventScroll: true });
  }

  async function begin() {
    if (start.disabled) return;
    if (resume.isBusy()) { toast('Still reading your resume. One moment.'); return; }
    voices?.quiet();
    start.disabled = true;
    setLabel(start, ai ? 'The AI is writing your questions…' : 'Preparing your questions…');
    try {
      await launch(app, setup);
    } catch (error) {
      toast(error.message);
      start.disabled = false;
      setLabel(start, 'Start interview');
    }
  }

  describe();
  show();
  return {
    destroy: () => { voices?.stop(); store.saveSetup(setup); }, // keep what was typed
    el: h('div.page.narrow', {},
      resumable && h('div.banner', {},
        h('span', {}, icon('rotate-ccw'), `You have an interview in progress, at question ${resumable.current + 1} of ${resumable.questions.length}.`),
        h('button.btn', { type: 'button', onclick: () => app.go('interview', { session: resumable }) }, 'Resume')),
      app.config.problem && h('div.banner.off', {}, h('span', {}, icon('circle-alert'), app.config.problem)),
      h('h1', {}, 'Set up your interview'),
      marks,
      h('form.wizard', { onsubmit: (event) => { event.preventDefault(); if (step < panels.length - 1) move(step + 1); else begin(); } },
        panels, h('div.wizard-foot', {}, back, next, start))),
  };
}
