import { api } from './api.js';
import { h, toast } from './dom.js';
import { hush } from './speech.js';
import { store } from './store.js';
import { icon } from './icons.js';
import { homeView } from './views/home.js';
import { setupView } from './views/setup.js';
import { resumeView } from './views/resume.js';
import { interviewView } from './views/interview.js';
import { resultsView } from './views/results.js';
import { progressView } from './views/progress.js';

const VIEWS = {
  home: homeView, setup: setupView, resume: resumeView, interview: interviewView, results: resultsView, progress: progressView,
};
const NAV = [['home', 'house', 'Home'], ['setup', 'mic', 'Practice'], ['resume', 'file-text', 'Resume'], ['progress', 'chart-line', 'Progress']];
const root = document.getElementById('view');
const nav = document.getElementById('nav');

export const app = {
  config: { mode: 'practice', provider: 'openai', destination: 'openai', vision: false, tts: true, transcribe: false, problem: '' }, go,
};
let cleanup = null;

// Each view returns { el, destroy? }. Leaving a view stops its timers and mic.
function go(name, params = {}) {
  cleanup?.();
  hush();
  cleanup = null;
  let view;
  try {
    view = VIEWS[name](app, params);
  } catch (error) {
    if (!root.childElementCount) throw error; // at startup, index.html repairs the page
    console.error(error);
    view = { el: h('div.page', {}, h('h1', {}, 'This page could not be shown'),
      h('p.lede', {}, 'Your saved interviews are safe. Reload the page, or start again from Practice.'),
      h('button.btn.primary', { type: 'button', onclick: () => location.reload() }, 'Reload')) };
  }
  cleanup = view.destroy ?? null;
  root.replaceChildren(view.el);
  for (const button of nav.querySelectorAll('[data-view]')) button.toggleAttribute('aria-current', button.dataset.view === name);
  window.scrollTo(0, 0);
  root.focus({ preventScroll: true });
}

function switchTheme() {
  const el = document.documentElement;
  el.dataset.theme = el.dataset.theme === 'dark' ? 'light' : 'dark';
  store.setTheme(el.dataset.theme);
}

document.getElementById('brand').onclick = () => go('home');
nav.append(
  ...NAV.map(([view, name, label]) => h('button', { type: 'button', 'data-view': view, onclick: () => go(view) }, icon(name), h('span', {}, label))),
  h('button.theme', { type: 'button', 'aria-label': 'Switch between light and dark', onclick: switchTheme }, icon('sun-moon')));

try {
  app.config = await api.config();
} catch (error) {
  toast(error.message);
}
go('home');
dispatchEvent(new Event('coach:started'));
