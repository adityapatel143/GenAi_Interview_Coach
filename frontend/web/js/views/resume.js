// The resume check: a page of its own, using the same job and resume as the interview.

import { h, toast } from '../dom.js';
import { aiTag, icon } from '../icons.js';
import { store } from '../store.js';
import { jobField, launch, loadSetup, resumeField } from './fields.js';
import { matchPanel } from './match.js';

export function resumeView(app) {
  const setup = loadSetup();
  const ai = app.config.mode === 'ai';
  const job = jobField(setup, () => match.reset());
  const resume = resumeField(setup, app.config, { changed: () => match.reset(), typed: () => match.edited() });
  const match = matchPanel({
    setup, mode: app.config.mode, isBusy: resume.isBusy, showText: resume.showText, setText: resume.setText,
    practise: (focus) => launch(app, setup, focus).catch((error) => toast(error.message)),
  });
  return {
    destroy: () => store.saveSetup(setup),
    el: h('div.page', {},
      app.config.problem && h('div.banner.off', {}, h('span', {}, icon('circle-alert'), app.config.problem)),
      h('div.head', {},
        aiTag(ai ? 'AI resume check' : 'Resume check'),
        h('h1', {}, 'How well does your resume fit the job?'),
        h('p.lede', {}, 'Get a score out of 100, see what is missing, and apply suggested edits one by one.')),
      h('div.inputs', {}, h('section.card', {}, job.box), h('section.card', {}, resume.box)),
      h('div.center', {}, match.button),
      match.panel),
  };
}
