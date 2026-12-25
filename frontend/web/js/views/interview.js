import { api } from '../api.js';
import { icon, iconButton, setLabel } from '../icons.js';
import { fillerCount, pace, paceLabel, turnsOf, wordCount } from '../analysis.js';
import { Camera, canFilm } from '../camera.js';
import { addClip, dropClip } from '../clips.js';
import { ask, h, toast } from '../dom.js';
import { answerOf, discard, finish, isScoring, onScored, save, score, skip } from '../session.js';
import { Listener, canRecognise, canRecord, checkMic, hush, interviewer, speak } from '../speech.js';
import { store } from '../store.js';
import { feedbackBody } from './feedback.js';

const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// `retry` reopens one question from a finished report, and returns there after.
export function interviewView(app, { session, retry = false }) {
  const maxTurns = Number(session.setup.followUps); // older interviews stored true or false
  const canUseMic = canRecord && (canRecognise || app.config.transcribe);
  const el = h('div.page.room');
  let listener = null;
  let stopping = null;
  let playback = null; // object URL of the latest recording
  let camera = null;
  let cameraStatus = '';
  const cameraBox = h('div.cam');
  let ticker = null;
  let lastTick = 0;
  let gone = false;
  let ui = {};
  let sending = false;
  let asking = false;

  const index = () => session.current;
  const q = () => session.questions[index()];
  const a = () => answerOf(session, index());

  // --- phases: answer → (followup), then feedback if this is a retry ----------

  function show(phase) {
    clearInterval(ticker);
    a().phase = phase;
    save(session);
    ui = {};
    el.replaceChildren(steps(), phase === 'feedback' ? feedbackPhase() : answerPhase(phase === 'followup'));
    if (camera) showCamera();
    window.scrollTo(0, 0);
  }

  function open(i) {
    session.current = i;
    const answer = a();
    // Interviews begun when feedback came after each answer may have stopped there.
    if (answer.phase === 'feedback') { queueMicrotask(next); return; }
    answer.turns = turnsOf(answer);
    dropPlayback();
    show(answer.phase ?? 'answer');
    // Also when resuming, where the question on screen may be a follow-up.
    read(answer.phase === 'followup' ? answer.turns.at(-1).question : q().question);
  }

  let warned = false;
  function read(text) {
    if (!app.config.tts || store.muted()) return;
    speak(text, store.character(), (played) => {
      if (played || warned || gone) return;
      warned = true;
      toast('This browser did not play the voice. Try Hear it again, or check your sound.');
    });
  }

  function steps() {
    if (retry) return h('p.crumb', {}, `${a().text ? 'Trying' : 'Answering'} question ${index() + 1}${a().text ? ' again' : ''}`);
    return h('div.where', {}, h('b', {}, `Question ${index() + 1} of ${session.questions.length}`), h('ol.steps', { 'aria-hidden': 'true' },
      session.questions.map((_, i) => {
        const done = session.answers[i];
        const state = i === index() ? 'now' : done?.skipped ? 'skipped' : done?.text ? 'done' : '';
        return h('li', { class: state });
      })));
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
    const mic = h('button.mic', { type: 'button', onclick: toggleMic, 'aria-pressed': 'false' }, icon('mic', 'when-off'), icon('square', 'when-on'), h('b', {}, 'Record'));
    const submit = iconButton('btn.primary', 'send', 'Submit answer', { onclick: () => send() });
    const words = h('b', {}, '0');
    const speed = h('b', {}, '–');
    const fillers = h('b', {}, '0');
    const time = h('strong', {}, minutes ? clock(minutes * 60) : '0:00');
    const timebar = h('span.timebar');
    const timer = h('div.timer', { role: 'timer' }, h('p.side-label', {}, icon('clock'), 'Time'), time, minutes ? h('div.track', {}, timebar) : null,
      h('small', {}, minutes ? 'left, then your answer is sent' : 'on this answer'));
    const audio = h('div.playback');
    const hints = h('div.hints');
    ui = { ...ui, text, wave, mic, submit, field, words, speed, fillers, time, timebar, timer, audio, isFollowUp };

    if (!isFollowUp) showHints(hints);
    lastTick = Date.now();
    tick();
    ticker = setInterval(tick, 250);
    stats();
    showPlayback();

    const muted = store.muted();
    const name = interviewer(store.character())?.name;
    const voiceName = h('span', { hidden: muted }, `Voice: ${name ?? 'default'}`);
    ui.face = h('i.face.lead', {}, name && !muted ? name[0] : icon('user'));
    const mute = iconButton('link', muted ? 'volume-2' : 'volume-x', muted ? 'Read questions aloud' : 'Stop reading aloud', {
      onclick: () => {
        store.setMuted(!store.muted());
        hush();
        voiceName.hidden = store.muted();
        setLabel(mute, store.muted() ? 'Read questions aloud' : 'Stop reading aloud');
      },
    });
    return h('div.desk', {},
      h('section', {},
        isFollowUp && h('ol.thread', { 'aria-label': 'Conversation so far' },
          [{ question: q().question, answer: answer.text }, ...answer.turns.slice(0, -1)].map((t) =>
            h('li', {}, h('b', {}, t.question), h('p', { title: t.answer }, t.answer)))),
        h('div.asks', {}, ui.face, h('div', {},
          h('p.kicker', {}, isFollowUp ? `${(app.config.tts && !muted && name) || 'Interviewer'} follows up` : q().topic),
          h('h1.question', { class: isFollowUp ? 'question next' : 'question' }, prompt))),
        app.config.tts && 'speechSynthesis' in window && h('p.voice', {},
          voiceName,
          iconButton('link', 'rotate-ccw', 'Hear it again', { onclick: () => speak(prompt, store.character()) }),
          mute),
        h('div.booth', {},
          canUseMic
            ? h('div.microw', {}, mic, wave)
            : h('p.note', {}, 'Voice input needs Chrome, Edge or Safari, so this one is typed.'),
          text, audio),
        h('div.row.actions', {}, submit,
          isFollowUp
            ? iconButton('btn', 'skip-forward', 'Pass', { onclick: passFollowUp })
            : !retry && iconButton('btn', 'skip-forward', 'Pass question', { onclick: passQuestion }),
          iconButton('btn.quiet', retry ? 'arrow-left' : 'log-out', retry ? 'Back to report' : 'Submit and quit', { onclick: leave })),
        h('p.keys', {}, canUseMic && [h('kbd', {}, 'R'), ' record or stop  '], h('kbd', {}, 'Ctrl'), ' + ', h('kbd', {}, 'Enter'), ' submit')),
      h('aside', {},
        timer,
        h('dl.live', {},
          h('div', {}, h('dt', {}, 'Words'), h('dd', {}, words)),
          h('div', {}, h('dt', {}, 'Pace'), h('dd', {}, speed)),
          h('div', {}, h('dt', {}, 'Fillers'), h('dd', {}, fillers))),
        !isFollowUp && q().hints.length > 0 && hints,
        canFilm && canUseMic && cameraBox));
  }

  // --- camera -------------------------------------------------------------------

  function showCamera() {
    const recording = Boolean(listener);
    cameraBox.replaceChildren(...[
      camera && camera.preview,
      cameraStatus && h('p.note', { role: 'status' }, cameraStatus),
      iconButton('link', 'video', camera ? 'Turn camera off' : 'Turn camera on', { disabled: recording, onclick: camera ? cameraOff : cameraOn }),
      camera && h('p.note', {}, recording ? 'Recording. Only you can see this.' : 'Records while you speak. Only you can see it.'),
    ].filter(Boolean));
    camera?.preview.play().catch(() => {}); // moving a video in the page pauses it
  }

  function newCamera() {
    const mine = new Camera({
      onStatus: (text) => { if (camera === mine) { cameraStatus = text; showCamera(); } },
      onLost: () => {
        if (camera !== mine) return;
        cameraOff();
        if (lobby) {
          Object.assign(lobby, { ready: false, problem: 'The camera was disconnected. Plug it back in and try again.' });
          showLobby();
        }
        else toast('The camera was disconnected. You can carry on without it.');
      },
    });
    return mine;
  }

  // From the interview itself. The clock waits while the browser asks for permission.
  async function cameraOn() {
    if (camera) return;
    const mine = newCamera();
    camera = mine;
    cameraStatus = 'Starting the camera…';
    showCamera();
    asking = true;
    try {
      await mine.open();
    } catch (error) {
      if (camera === mine) { cameraOff(); toast(error.message); }
      return;
    } finally { asking = false; }
    if (camera === mine) mine.loadTracking();
  }

  function cameraOff() {
    camera?.close();
    camera = null;
    cameraStatus = '';
    showCamera();
  }

  // --- camera check, before the first question and its clock start -----------------

  let lobby = null; // { ready, problem, mic, micProblem, checked } while the check is on screen

  async function checkCamera() {
    camera?.close();
    const mine = newCamera();
    camera = mine;
    cameraStatus = '';
    lobby = { ready: false, problem: '', mic: 'Not checked yet' };
    showLobby();
    try {
      await mine.open();
    } catch (error) {
      if (camera !== mine || !lobby) return;
      camera = null;
      lobby.problem = error.message;
      showLobby();
      return;
    }
    if (camera !== mine || !lobby) return;
    lobby.ready = true;
    lobby.mic = 'Checking…';
    showLobby();
    mine.loadTracking();
    // Video is recorded along with speech, so ask for the microphone now as well.
    let mic = 'Ready';
    let micProblem = false;
    try { await checkMic(); } catch (error) { mic = error.message; micProblem = true; }
    if (camera !== mine || !lobby) return;
    Object.assign(lobby, { mic, micProblem, checked: true });
    showLobby();
  }

  function showLobby() {
    const { ready, problem, mic, micProblem, checked } = lobby;
    const start = () => { lobby = null; begin(); };
    const without = () => {
      cameraOff();
      session.setup.camera = 'off'; // for this interview only
      start();
    };
    el.replaceChildren(h('section.lobby', {},
      h('h1', {}, 'Check your camera'),
      h('p.lede', {}, 'The question and its timer start only when you press Start.'),
      h('div.lobby-row', {},
        h('div.cam', {}, camera && ready ? camera.preview : h('div.no-picture', {}, icon('camera'), problem ? 'No picture' : 'Waiting for the camera…')),
        h('div', {},
          h('dl.live', { role: 'status' },
            h('div', {}, h('dt', {}, 'Camera'), h('dd', {}, problem ? 'Not available' : ready ? 'Ready' : 'Waiting for permission')),
            h('div', {}, h('dt', {}, 'Microphone'), h('dd', {}, mic))),
          problem && h('p.problem', { role: 'alert' }, problem),
          !ready && !problem && h('p.note', {}, 'Your browser may ask to use the camera. Choose Allow.'),
          ready && h('p.note', {}, 'Sit so your head and shoulders are in the picture. Only you can see this.'),
          h('div.row', {},
            ready && iconButton('btn.gold.big', 'mic', 'Start', { disabled: !checked, onclick: start }),
            problem && h('button.btn.primary', { type: 'button', onclick: checkCamera }, 'Try again'),
            micProblem && !problem && h('button.btn', { type: 'button', onclick: checkCamera }, 'Check again'),
            h('button.btn', { type: 'button', onclick: without }, 'Continue without camera'))))));
    if (camera && ready) camera.preview.play().catch(() => {});
  }

  function keepClip(clip) {
    if (!clip) return;
    (a().camera ??= []).push({ id: addClip(clip), report: clip.report });
  }

  function showHints(box) {
    const answer = a();
    const all = q().hints;
    box.replaceChildren(
      ...all.slice(0, answer.hintsUsed).map((x) => h('p', {}, x)),
      ...(answer.hintsUsed < all.length ? [iconButton('link', 'lightbulb', answer.hintsUsed ? 'Another hint' : 'Stuck? Get a hint', {
        onclick: () => { answer.hintsUsed += 1; save(session); showHints(box); },
      })] : []));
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
    // Add up time on screen, so closing the tab pauses the clock. It also pauses while an
    // answer is being sent, and carries on if that answer turns out to be empty.
    ui.face?.classList.toggle('talking', Boolean(window.speechSynthesis?.speaking));
    if (sending || asking) { lastTick = Date.now(); return; }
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
    if (left === 0) send({ timedOut: true });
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
    camera?.startClip(mine.stream);
    showCamera();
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
    const filming = camera?.stopClip(); // before the microphone track ends
    const { blob, seconds, text: heard } = await mine.stop();
    const clip = await filming;
    let spoken = heard;
    // Browsers without speech recognition: have the server transcribe instead.
    if (!spoken && app.config.transcribe && blob.size) {
      mic.querySelector('b').textContent = 'Transcribing…';
      try { spoken = (await api.transcribe(blob)).text; } catch (error) { toast(error.message); }
    }
    listener = null;
    if (gone) return;
    keepClip(clip);
    showCamera();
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

  // Sends the answer on screen. When time has run out, it stops the recording first and
  // sends whatever was said; with nothing to send, it moves on.
  async function send({ timedOut = false } = {}) {
    if (sending) return;
    sending = true;
    try {
      ui.submit.disabled = true;
      // The live transcript is already in the box, so a failure here loses no words.
      try { await stopMic(); } catch { listener?.cancel(); listener = null; }
      if (gone) return;
      hush();
      const answer = a();
      const has = (ui.isFollowUp ? answer.followUpDraft : answer.draft)?.trim();
      if (timedOut) toast(has ? 'Time is up. Your answer was sent.' : 'Time is up. Moving on.');
      if (!ui.isFollowUp) {
        const text = (answer.draft ?? '').trim();
        if (!text) {
          if (timedOut) { if (!retry) skip(session, index()); next(); return; }
          toast('Record or type an answer first, or pass.');
          return;
        }
        Object.assign(answer, { text, result: null, skipped: false, turns: [], followUpDraft: '' });
      } else {
        const text = (answer.followUpDraft ?? '').trim();
        if (!text) {
          if (timedOut) { complete(); return; }
          toast('Record or type a reply first, or pass.');
          return;
        }
        answer.turns.at(-1).answer = text;
        answer.followUpDraft = '';
      }
      save(session);
      if (answer.turns.length < maxTurns && await askFollowUp(answer)) return;
      if (gone) return;
      complete();
    } finally {
      sending = false;
      if (ui.submit) { ui.submit.disabled = false; setLabel(ui.submit, 'Submit answer'); }
    }
  }

  function complete() {
    score(session, index());
    if (retry) show('feedback'); else next(); // feedback waits until every question is done
  }

  // Ends the conversation. The follow-up left open is dropped, not marked down.
  async function passFollowUp() {
    if (sending) return;
    sending = true;
    try {
      await dropRecording();
      if (gone) return;
      hush();
      a().followUpDraft = '';
      complete();
    } finally { sending = false; }
  }

  // True if the interviewer asked something more; false if it is time to move on.
  async function askFollowUp(answer) {
    setLabel(ui.submit, 'Thinking about your answer…');
    try {
      const { follow_up: question, done } = await api.followUp({
        question: q().question, answer: answer.text, turns: answer.turns, max_turns: maxTurns,
        key_points: q().key_points, level: session.setup.level, style: session.setup.style,
      });
      if (gone) return true;
      if (done) return false;
      answer.turns.push({ question, answer: '' });
      answer.elapsed = 0; // each reply gets the full time
      dropPlayback();
      show('followup');
      read(question);
      return true;
    } catch {
      return false; // A follow-up is a bonus. Score the answer without it.
    }
  }

  async function passQuestion() {
    if (sending) return;
    sending = true;
    try {
      await dropRecording();
      if (gone) return;
      hush();
      skip(session, index());
      next();
    } finally { sending = false; }
  }

  // Stops recording without keeping it.
  async function dropRecording() {
    if (stopping) await stopping.catch(() => {});
    if (!listener) return;
    camera?.stopClip();
    listener.cancel();
    listener = null;
  }

  function next() {
    if (retry) { save(session); app.go('results', { session }); return; }
    if (index() + 1 < session.questions.length) { open(index() + 1); return; }
    finish(session);
    app.go('results', { session });
  }

  // Submit and quit: scores everything answered so far, including the answer in progress.
  async function leave() {
    if (retry) { app.go('results', { session }); return; }
    const total = session.questions.length;
    const answers = session.questions.map((_, i) => session.answers[i] ?? {});
    const current = Boolean(listener || a().draft?.trim());
    const answered = answers.filter((x, i) => x.text || (i === index() && current)).length;
    if (!answered && !answers.some((x) => x.skipped)) {
      const ok = await pausedAsk('Quit this interview?', 'You have not answered anything yet, so there is nothing to submit.', 'Quit');
      if (ok && !gone) { discard(session); app.go('setup'); }
      return;
    }
    const left = total - answers.filter((x, i) => x.text || x.skipped || (i === index() && current)).length;
    const ok = await pausedAsk('Submit and quit?', [
      `You have answered ${answered} of ${total} questions. Everything up to now will be scored${current ? ', including the answer you are on' : ''}.`,
      left > 0 && `The other ${left === 1 ? 'question is' : `${left} questions are`} left out and will not lower your score.`,
    ].filter(Boolean).join(' '), 'Submit and quit');
    if (!ok || gone) return;

    if (listener) toast('Saving your recording…');
    try { await stopMic(); } catch { listener?.cancel(); listener = null; }
    if (gone) return;
    keepDraft();
    finish(session);
    app.go('results', { session });
    toast('Your answers were submitted.');
  }

  // Turns what is in the box into an answer, whether or not it was submitted.
  function keepDraft() {
    const answer = a();
    if (answer.skipped) return;
    if (ui.isFollowUp) {
      answer.turns.at(-1).answer = (answer.followUpDraft ?? '').trim(); // empty ones are dropped
    } else {
      const text = (answer.draft ?? '').trim();
      if (!text) return;
      Object.assign(answer, { text, turns: [] });
    }
    if (!isScoring(session, index())) score(session, index());
  }

  // The clock waits while a question is on screen about leaving.
  async function pausedAsk(...words) {
    asking = true;
    try { return await ask(words[0], words[1], words[2], 'Keep going'); } finally { asking = false; }
  }

  // --- feedback, when one question is tried again from the report -------------------

  function feedbackPhase() {
    const answer = a();
    const i = index();
    // A reload can interrupt scoring, so pick it up again.
    if (!answer.result && !answer.error && !isScoring(session, i)) score(session, i);
    const actions = h('div.row', {},
      h('button.btn.primary', { type: 'button', onclick: next }, 'Back to report'),
      h('button.btn', { type: 'button', onclick: tryAgain }, 'Try again'));

    let body;
    if (answer.result) body = [feedbackBody(q(), answer, { config: app.config, save: () => save(session) }), actions];
    else if (answer.error) {
      body = [h('div.banner', {}, h('span', {}, `Your answer is saved, but scoring failed. ${answer.error}`),
        h('button.btn', { type: 'button', onclick: () => { score(session, i); show('feedback'); } }, 'Score again')), actions];
    } else body = [h('p.thinking', { role: 'status' }, 'Reviewing your answer…')];
    return h('section.review', {}, h('p.kicker', {}, q().topic), h('h1.question.small', {}, q().question), body);
  }

  function tryAgain() {
    const answer = a();
    (answer.camera ?? []).forEach((r) => dropClip(r.id));
    // Start fresh, but leave the earlier words in place to build on.
    Object.assign(answer, {
      elapsed: 0, draft: answer.text ?? '', seconds: 0, spokenWords: 0, followUpDraft: '', camera: [],
    });
    dropPlayback();
    show('answer');
    read(q().question);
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

  const begin = () => { if (retry) tryAgain(); else open(session.current); showCamera(); };
  if (session.setup.camera === 'on' && canFilm && canUseMic) checkCamera(); else begin();
  return {
    el,
    destroy() {
      gone = true;
      clearInterval(ticker);
      listener?.cancel();
      camera?.close();
      dropPlayback();
      document.removeEventListener('keydown', onKey);
      unsubscribe();
    },
  };
}
