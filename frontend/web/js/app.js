import { api } from './api.js';
import { toast } from './dom.js';
import { hush } from './speech.js';
import { store } from './store.js';
import { setupView } from './views/setup.js';
import { interviewView } from './views/interview.js';
import { resultsView } from './views/results.js';
import { progressView } from './views/progress.js';

const VIEWS = { setup: setupView, interview: interviewView, results: resultsView, progress: progressView };
const root = document.getElementById('view');

export const app = { config: { mode: 'practice', tts: true, transcribe: false }, go };
let cleanup = null;

// Each view returns { el, destroy? }. Leaving a view stops its timers and mic.
function go(name, params = {}) {
  cleanup?.();
  hush();
  const view = VIEWS[name](app, params);
  cleanup = view.destroy ?? null;
  root.replaceChildren(view.el);
  document.getElementById('nav-practice').toggleAttribute('aria-current', name === 'setup');
  document.getElementById('nav-progress').toggleAttribute('aria-current', name === 'progress');
  window.scrollTo(0, 0);
  root.focus({ preventScroll: true });
}

document.getElementById('brand').onclick = () => go('setup');
document.getElementById('nav-practice').onclick = () => go('setup');
document.getElementById('nav-progress').onclick = () => go('progress');
document.getElementById('theme').onclick = () => {
  const el = document.documentElement;
  const dark = (el.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
  el.dataset.theme = dark ? 'light' : 'dark';
  store.setTheme(el.dataset.theme);
};

try {
  app.config = await api.config();
} catch (error) {
  toast(error.message);
}
const mode = document.getElementById('mode');
mode.hidden = false;
mode.textContent = app.config.mode === 'ai' ? 'AI coach' : 'Practice mode';
mode.title = app.config.mode === 'ai'
  ? 'Questions and feedback come from the AI model.'
  : 'No API key set: built-in questions and rule-based scoring.';
go('setup');
