// The front page: what the AI does for a student, and the quickest ways to start.

import { h } from '../dom.js';
import { aiTag, icon, iconButton } from '../icons.js';
import { goesTo, isLocal } from '../provider.js';
import { store } from '../store.js';
import { ROLES, loadSetup } from './fields.js';

// [icon, title, text, needs the AI]
const FEATURES = [
  ['message-circle', 'It asks follow-up questions', 'The AI listens to your answer and asks about what you said, the way a real interviewer does.'],
  ['target', 'Questions made for your job', 'Paste any job post and add your resume. The AI asks about that role and your own projects.'],
  ['list-checks', 'Feedback on every answer', 'A score, what you covered, what you missed, and a stronger example to learn from.'],
  ['file-text', 'A resume check in seconds', 'See how well you fit the job out of 100, then apply suggested edits with one click.'],
  ['video', 'See yourself on camera', 'Watch your answers back, find where you looked away, and ask the AI about light and posture.'],
  ['chart-line', 'Know what to practise next', 'Your weakest topics turn into your next interview, so every session counts.'],
];
const STEPS = [
  ['briefcase', 'Paste the job post', 'Or pick an example, such as a campus placement.'],
  ['mic', 'Answer out loud', 'Your interviewer asks. You speak, or type if you prefer.'],
  ['award', 'Read your report', 'See your score, fix one thing, and try again.'],
];
const STARTS = [
  ['graduation-cap', 'Campus placement'], ['briefcase', 'Internship'], ['chart-line', 'Data analyst'], ['sparkles', 'GenAI engineer'],
];

function example() {
  const line = (who, text) => h(`p.say.${who}`, {}, text);
  return h('figure.demo', { 'aria-label': 'An example conversation with the AI interviewer' },
    h('div.demo-top', {},
      h('i.face', {}, 'M'),
      h('div', {}, h('b', {}, 'Maya'), h('small', {}, 'AI interviewer')),
      h('div.eq', { 'aria-hidden': 'true' }, Array.from({ length: 5 }, () => h('i')))),
    line('them', 'Tell me about a project you are proud of.'),
    line('you', 'I built a library app that 200 students at my college use.'),
    line('them', '200 students is a lot. What broke first, and how did you fix it?'),
    h('div.demo-score', {},
      h('span', {}, icon('check'), 'Clear result'), h('span', {}, icon('check'), 'Real numbers'), h('span.todo', {}, icon('lightbulb'), 'Say what you learned')),
    h('figcaption', {}, 'Example'));
}

export function homeView(app) {
  const ai = app.config.mode === 'ai';
  const resumable = store.current();
  const startWith = (role) => {
    const setup = loadSetup();
    delete setup.match;
    delete setup.review;
    store.saveSetup({ ...setup, jd: ROLES[role], level: 'fresher' });
    app.go('setup');
  };
  return {
    el: h('div.home', {},
      h('section.hero', {}, h('div.wrap', {},
        h('div', {},
          aiTag('AI interview coach for students'),
          h('h1', {}, 'Your first interview should not be your first try'),
          h('p', {}, 'Practise out loud with an AI interviewer that listens, asks follow-up questions and shows you exactly how to improve.'),
          h('div.row', {},
            iconButton('btn.gold.big', 'mic', 'Start practising', { onclick: () => app.go('setup') }),
            iconButton('btn.clear.big', 'file-text', 'Check my resume', { onclick: () => app.go('resume') })),
          resumable && h('button.resume-link', { type: 'button', onclick: () => app.go('interview', { session: resumable }) },
            icon('rotate-ccw'), `Resume your interview at question ${resumable.current + 1} of ${resumable.questions.length}`)),
        example())),

      (!ai || app.config.problem) && h('div.wrap', {}, h('div.banner.off', {}, h('span', {}, icon('circle-alert'), app.config.problem
        || 'The AI is switched off, so you are in practice mode: built-in questions and rule-based scoring. To switch it on, add an OpenAI key to .env, or set LLM_PROVIDER=ollama to use a model on this computer.'))),

      h('section.wrap.band', {},
        h('h2', {}, 'What the AI does for you'),
        h('div.features', {}, FEATURES.map(([name, title, text]) =>
          h('article', {}, h('i.tile-icon', {}, icon(name)), h('h3', {}, title), h('p', {}, text))))),

      h('section.how', {}, h('div.wrap', {},
        h('h2', {}, 'Ready in a minute'),
        h('ol', {}, STEPS.map(([name, title, text]) =>
          h('li', {}, h('i', {}, icon(name)), h('h3', {}, title), h('p', {}, text)))))),

      h('section.wrap.band', {},
        h('h2', {}, 'Pick one and start now'),
        h('div.starts', {}, STARTS.map(([name, role]) =>
          h('button', { type: 'button', onclick: () => startWith(role) }, h('i.tile-icon', {}, icon(name)), h('b', {}, role), icon('arrow-right', 'go'))))),

      h('footer.wrap', {},
        h('p', {}, icon('shield-check'), isLocal(app.config) && ai ? 'The AI runs on this computer. Your videos and history stay in this browser.' : 'Your videos and history stay in this browser.'),
        h('p', {}, icon('sparkles'), ai ? `Your answers and resume text are ${goesTo(app.config)}. The AI can make mistakes.` : 'No AI is in use, so your answers stay on this computer.'))),
  };
}
