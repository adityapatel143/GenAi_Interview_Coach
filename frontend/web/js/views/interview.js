import { api } from '../api.js';
import { fillerCount, pace, paceLabel, turnsOf, wordCount } from '../analysis.js';
import { ask, h, toast } from '../dom.js';
import { answerOf, finish, isScoring, onScored, save, score, skip } from '../session.js';
import { Listener, canRecognise, canRecord, hush, speak } from '../speech.js';
import { store } from '../store.js';
import { feedbackBody } from './feedback.js';

const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// `retry` reopens one question from a finished report, and returns there after.
export function interviewView(app, { session, retry = false }) {
  const coaching = retry || session.setup.coaching === 'coach';
  const maxTurns = Number(session.setup.followUps); // older interviews stored true or false
  const canUseMic = canRecord && (canRecognise || app.config.transcribe);
  const el = h('div.page.room');
  let listener = null;
  let stopping = null;
  let playback = null; // object URL of the latest recording
  let ticker = null;
  let lastTick = 0;
  let gone = false;
  let ui = {};

  const index = () => session.current;
  const q = () => session.questions[index()];
  const a = () => answerOf(session, index());

  // --- phases: answer → (followup) → (feedback) -----------------------------

  function show(phase) {
    clearInterval(ticker);
    a().phase = phase;
    save(session);
    ui = {};
    el.replaceChildren(steps(), phase === 'feedback' ? feedbackPhase() : answerPhase(phase === 'followup'));
    window.scrollTo(0, 0);
  }

  function open(i) {
    session.current = i;
    const answer = a();
    answer.turns = turnsOf(answer);
    dropPlayback();
    if (!answer.phase) read(q().question);
    show(answer.phase ?? 'answer');
  }

  const read = (text) => { if (app.config.tts && !store.muted()) speak(text); };

  function steps() {
    if (retry) return h('p.crumb', {}, `Trying question ${index() + 1} again`);
    return h('ol.steps', { 'aria-label': `Question ${index() + 1} of ${session.questions.length}` },
      session.questions.map((_, i) => {
        const done = session.answers[i];
        const state = i === index() ? 'now' : done?.skipped ? 'skipped' : done?.text ? 'done' : '';
        const note = coaching && done?.result && !done.skipped && i !== index() ? `${done.result.score}/10` : '';
        return h('li', { class: state }, h('span', {}, `${i + 1}`), note && h('b', {}, note));
      }));
  }

  // --- answering --------------------------------------------------------------

  function answerPhase(isFollowUp) {
    const answer = a();
    const field = isFollowUp ? 'followUpDraft' : 'draft';
    const prompt = isFollowUp ? answer.turns.at(-1).question : q().question;
    const minutes = session.setup.minutes;

    const text = h('textarea.answer', {
      rows: 7, maxlength: 18000, 'aria-label': 'Your answer', value: answer[field] ?? '',
      placeholder: canUseMic ? 'Press Record and speak, or type here.' : 'Type your answer here.',
      oninput: () => { answer[field] = text.value; stats(); save(session); },
    });
    const wave = h('div.wave', { 'aria-hidden': 'true' }, Array.from({ length: 48 }, () => h('i')));
    const mic = h('button.mic', { type: 'button', onclick: toggleMic, 'aria-pressed': 'false' }, h('span'), h('b', {}, 'Record'));
    const submit = h('button.btn.primary', { type: 'button', onclick: () => send() }, 'Submit answer');
    const words = h('b', {}, '0');
    const speed = h('b', {}, '–');
    const fillers = h('b', {}, '0');
    const time = h('strong', {}, minutes ? clock(minutes * 60) : '0:00');
    const timebar = h('span.timebar');
    const timer = h('div.timer', { role: 'timer' }, time, minutes ? h('div.track', {}, timebar) : null,
      h('small', {}, minutes ? 'left for this question' : 'on this question'));
    const audio = h('div.playback');
    const hints = h('div.hints');
    ui = { text, wave, mic, submit, field, words, speed, fillers, time, timebar, timer, audio, isFollowUp };

    if (!isFollowUp) {
      showHints(hints);
      lastTick = Date.now();
      tick();
      ticker = setInterval(tick, 250);
    }
    stats();
    showPlayback();

    const muted = store.muted();
    return h('div.desk', {},
      h('section', {},
        isFollowUp && h('ol.thread', { 'aria-label': 'Conversation so far' },
          [{ question: q().question, answer: answer.text }, ...answer.turns.slice(0, -1)].map((t) =>
            h('li', {}, h('b', {}, t.question), h('p', { title: t.answer }, t.answer)))),
        h('p.kicker', {}, isFollowUp ? 'Interviewer follows up' : q().topic),
        h('h1.question', { class: isFollowUp ? 'question next' : 'question' }, prompt),
        app.config.tts && 'speechSynthesis' in window && h('p.voice', {},
          h('button.link', { type: 'button', onclick: () => speak(prompt) }, 'Hear it again'),
          h('button.link', {
            type: 'button', 'aria-pressed': String(muted),
            onclick: (e) => {
              store.setMuted(!store.muted());
              hush();
              e.target.textContent = store.muted() ? 'Read questions aloud' : 'Stop reading aloud';
            },
          }, muted ? 'Read questions aloud' : 'Stop reading aloud')),
        h('div.booth', {},
          canUseMic
            ? h('div.microw', {}, mic, wave)
            : h('p.note', {}, 'Voice input needs Chrome, Edge or Safari, so this one is typed.'),
          text, audio),
        h('div.row', {}, submit,
          isFollowUp
            ? h('button.btn', { type: 'button', onclick: moveOn }, 'Move on')
            : !retry && h('button.btn', { type: 'button', onclick: skipQuestion }, 'Skip question'),
          h('button.btn.plain', { type: 'button', onclick: leave }, retry ? 'Back to report' : 'End interview')),
        h('p.keys', {}, canUseMic && [h('kbd', {}, 'R'), ' record or stop  '], h('kbd', {}, 'Ctrl'), ' + ', h('kbd', {}, 'Enter'), ' submit')),
      h('aside', {},
        !isFollowUp && timer,
        h('dl.live', {},
          h('div', {}, h('dt', {}, 'Words'), h('dd', {}, words)),
          h('div', {}, h('dt', {}, 'Pace'), h('dd', {}, speed)),
          h('div', {}, h('dt', {}, 'Fillers'), h('dd', {}, fillers))),
        !isFollowUp && q().hints.length > 0 && hints));
  }

  function showHints(box) {
    const answer = a();
    const all = q().hints;
    box.replaceChildren(
      ...all.slice(0, answer.hintsUsed).map((x) => h('p', {}, x)),
      ...(answer.hintsUsed < all.length ? [h('button.link', {
        type: 'button', onclick: () => { answer.hintsUsed += 1; save(session); showHints(box); },
      }, answer.hintsUsed ? 'Another hint' : 'Stuck? Get a hint')] : []));
  }

  function stats() {
    const value = ui.text.value;
    const answer = a();
    ui.words.textContent = wordCount(value);
    ui.fillers.textContent = fillerCount(value);
    const live = listener?.active;
    const spoken = (answer.spokenWords ?? 0) + (live ? wordCount(listener.latest ?? '') : 0);
    const wpm = pace(spoken, answer.seconds + (live ? listener.seconds : 0));
    ui.speed.textContent = wpm ? `${wpm} wpm, ${paceLabel(wpm)}` : '–';
  }

  function tick() {
    // Add up time on screen, so closing the tab pauses the clock.
    const answer = a();
    const before = Math.floor(answer.elapsed ?? 0);
    answer.elapsed = (answer.elapsed ?? 0) + (Date.now() - lastTick) / 1000;
    lastTick = Date.now();
    const elapsed = Math.floor(answer.elapsed);
    if (elapsed !== before && elapsed % 5 === 0) save(session);
    const limit = session.setup.minutes * 60;
    if (!limit) { ui.time.textContent = clock(elapsed); return; }
    const left = Math.max(0, limit - elapsed);
    ui.time.textContent = clock(left);
    ui.timebar.style.setProperty('--w', `${(left / limit) * 100}%`);
    ui.timer.classList.toggle('low', left <= limit * 0.2);
    if (left > 0) return;
    clearInterval(ticker);
    if (coaching) {
      ui.timer.querySelector('small').textContent = 'Time is up. Finish your thought, then submit.';
    } else {
      toast('Time is up. Moving on.');
      send({ timedOut: true });
    }
  }

  // --- microphone ---------------------------------------------------------------

  async function toggleMic() {
    if (listener) { await stopMic(); return; }
    hush();
    const { text, field, mic, wave } = ui;
    const answer = a();
    const before = text.value.trim();
    const levels = Array(48).fill(0);
    const put = (spoken) => {
      listener.latest = spoken;
      text.value = [before, spoken].filter(Boolean).join(' ');
      answer[field] = text.value;
      text.scrollTop = text.scrollHeight;
      stats();
    };
    const mine = new Listener({
      onText: put,
      onError: toast,
      onLevel: (level) => {
        levels.push(level); levels.shift();
        [...wave.children].forEach((bar, i) => bar.style.setProperty('--h', levels[i].toFixed(2)));
      },
    });
    listener = mine;
    mic.disabled = true;
    try {
      await mine.start();
    } catch (error) {
      listener = null;
      mic.disabled = false;
      toast(error.message);
      return;
    }
    if (gone || listener !== mine) { mine.cancel(); return; }
    mic.disabled = false;
    mic.setAttribute('aria-pressed', 'true');
    mic.querySelector('b').textContent = 'Stop';
    text.readOnly = true;
    mine.before = before;
  }

  // Safe to call twice: the second caller waits for the first.
  function stopMic() {
    if (!listener) return Promise.resolve();
    stopping ??= finishRecording().finally(() => { stopping = null; });
    return stopping;
  }

  async function finishRecording() {
    const mine = listener;
    const { text, field, mic, wave } = ui;
    const answer = a();
    if (!mine.active) { mine.cancel(); listener = null; return; }
    mic.disabled = true;
    const { blob, seconds, text: heard } = await mine.stop();
    let spoken = heard;
    // Browsers without speech recognition: have the server transcribe instead.
    if (!spoken && app.config.transcribe && blob.size) {
      mic.querySelector('b').textContent = 'Transcribing…';
      try { spoken = (await api.transcribe(blob)).text; } catch (error) { toast(error.message); }
    }
    listener = null;
    if (gone) return;
    if (spoken) {
      answer[field] = [mine.before, spoken].filter(Boolean).join(' ');
      answer.seconds += seconds;
      answer.spokenWords = (answer.spokenWords ?? 0) + wordCount(spoken);
      text.value = answer[field];
    } else {
      toast('No speech was picked up. Try again, or type your answer.');
    }
    dropPlayback();
    playback = URL.createObjectURL(blob);
    save(session);
    text.readOnly = false;
    mic.disabled = false;
    mic.setAttribute('aria-pressed', 'false');
    mic.querySelector('b').textContent = answer[field] ? 'Record more' : 'Record';
    [...wave.children].forEach((bar) => bar.style.setProperty('--h', 0));
    stats();
    showPlayback();
  }

  const showPlayback = () => ui.audio.replaceChildren(...(playback
    ? [h('span', {}, 'Listen back'), h('audio', { controls: true, src: playback })] : []));
  const dropPlayback = () => { if (playback) URL.revokeObjectURL(playback); playback = null; };

  // --- moving on ----------------------------------------------------------------

  let sending = false;
  async function send({ timedOut = false } = {}) {
    if (sending) return;
    sending = true;
    try {
      ui.submit.disabled = true;
      await stopMic();
      if (gone) return;
      hush();
      const answer = a();
      if (!ui.isFollowUp) {
        const text = (answer.draft ?? '').trim();
        if (!text) {
          if (timedOut) { skip(session, index()); next(); return; }
          toast('Record or type an answer first, or skip the question.');
          return;
        }
        Object.assign(answer, { text, result: null, skipped: false, turns: [], followUpDraft: '' });
      } else {
        const text = (answer.followUpDraft ?? '').trim();
        if (!text) { toast('Record or type a reply first, or choose Move on.'); return; }
        answer.turns.at(-1).answer = text;
        answer.followUpDraft = '';
      }
      save(session);
      if (answer.turns.length < maxTurns && await askFollowUp(answer)) return;
      if (gone) return;
      complete();
    } finally {
      sending = false;
      if (ui.submit) { ui.submit.disabled = false; ui.submit.textContent = 'Submit answer'; }
    }
  }

  function complete() {
    score(session, index());
    if (coaching) show('feedback'); else next();
  }

  // Ends the conversation. The question left open is dropped, not marked down.
  async function moveOn() {
    if (sending) return;
    sending = true;
    try {
      if (listener) await stopMic();
      if (gone) return;
      hush();
      a().followUpDraft = '';
      complete();
    } finally { sending = false; }
  }

  // True if the interviewer asked something more; false if it is time to move on.
  async function askFollowUp(answer) {
    ui.submit.textContent = 'Listening to your answer…';
    try {
      const { follow_up: question, done } = await api.followUp({
        question: q().question, answer: answer.text, turns: answer.turns, max_turns: maxTurns,
        key_points: q().key_points, level: session.setup.level, style: session.setup.style,
      });
      if (gone) return true;
      if (done) return false;
      answer.turns.push({ question, answer: '' });
      dropPlayback();
      show('followup');
      read(question);
      return true;
    } catch {
      return false; // A follow-up is a bonus. Score the answer without it.
    }
  }

  async function skipQuestion() {
    if (listener) await stopMic();
    if (gone) return;
    skip(session, index());
    if (coaching) show('feedback'); else next();
  }

  function next() {
    if (retry) { save(session); app.go('results', { session }); return; }
    if (index() + 1 < session.questions.length) { open(index() + 1); return; }
    finish(session);
    app.go('results', { session });
  }

  async function leave() {
    if (!retry) {
      const left = session.questions.length - Object.values(session.answers).filter((x) => x.text || x.skipped).length;
      const ok = await ask('End this interview?', `${left} unanswered ${left === 1 ? 'question counts' : 'questions count'} as skipped. You can also leave this page and resume later.`, 'End and see report', 'Keep going');
      if (!ok || gone) return;
      finish(session);
    }
    app.go('results', { session });
  }

  // --- feedback -------------------------------------------------------------------

  function feedbackPhase() {
    const answer = a();
    const i = index();
    // A reload can interrupt scoring, so pick it up again.
    if (!answer.result && !answer.error && !isScoring(session, i)) score(session, i);
    const last = i + 1 === session.questions.length;
    const actions = h('div.row', {},
      h('button.btn.primary', { type: 'button', onclick: next }, retry ? 'Back to report' : last ? 'See full report' : 'Next question'),
      h('button.btn', { type: 'button', onclick: tryAgain }, answer.skipped ? 'Answer it after all' : 'Try again'));

    let body;
    if (answer.result) body = [feedbackBody(q(), answer), actions];
    else if (answer.error) {
      body = [h('div.banner', {}, h('span', {}, `Your answer is saved, but scoring failed. ${answer.error}`),
        h('button.btn', { type: 'button', onclick: () => { score(session, i); show('feedback'); } }, 'Score again')), actions];
    } else body = [h('p.thinking', { role: 'status' }, 'Reviewing your answer…')];
    return h('section.review', {}, h('p.kicker', {}, q().topic), h('h1.question.small', {}, q().question), body);
  }

  function tryAgain() {
    const answer = a();
    // Start fresh, but leave the earlier words in place to build on.
    Object.assign(answer, {
      elapsed: 0, draft: answer.text ?? '', seconds: 0, spokenWords: 0, followUpDraft: '',
    });
    dropPlayback();
    show('answer');
  }

  // --- wiring ---------------------------------------------------------------------

  function onKey(event) {
    if (document.querySelector('dialog[open]')) return;
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && ui.submit) { event.preventDefault(); send(); return; }
    const typing = event.target.closest?.('textarea:not([readonly]), input, select');
    if (event.key.toLowerCase() === 'r' && !typing && !event.ctrlKey && !event.metaKey && !event.altKey && ui.mic?.isConnected && !ui.mic.disabled) {
      event.preventDefault();
      toggleMic();
    }
  }
  document.addEventListener('keydown', onKey);
  const unsubscribe = onScored((s, i) => {
    if (s === session && i === index() && a().phase === 'feedback') show('feedback');
  });

  if (retry) tryAgain(); else open(session.current);
  return {
    el,
    destroy() {
      gone = true;
      clearInterval(ticker);
      listener?.cancel();
      dropPlayback();
      document.removeEventListener('keydown', onKey);
      unsubscribe();
    },
  };
}
