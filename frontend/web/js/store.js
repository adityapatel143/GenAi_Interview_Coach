// Everything the app remembers lives in this browser's localStorage.

const read = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(`coach.${key}`)) ?? fallback; } catch { return fallback; }
};
const write = (key, value) => {
  try { localStorage.setItem(`coach.${key}`, JSON.stringify(value)); return true; } catch { return false; }
};

const MAX_HISTORY = 50;

export const store = {
  setup: () => read('setup', {}),
  saveSetup: (setup) => write('setup', setup),

  current: () => read('current', null),
  saveCurrent: (session) => write('current', session),
  clearCurrent: () => localStorage.removeItem('coach.current'),

  history: () => read('history', []), // newest first
  saveToHistory(session) {
    const rest = read('history', []);
    const at = rest.findIndex((s) => s.id === session.id);
    if (at >= 0) rest[at] = session; else rest.unshift(session);
    return write('history', rest.slice(0, MAX_HISTORY));
  },
  clearHistory: () => localStorage.removeItem('coach.history'),

  muted: () => read('muted', false),
  setMuted: (muted) => write('muted', muted),
  // One choice for the whole app, so resumed and repeated interviews use it too.
  character: () => read('character', read('setup', {}).character ?? 'maya'),
  setCharacter: (id) => write('character', id),
  setTheme: (theme) => write('look', theme),
};
