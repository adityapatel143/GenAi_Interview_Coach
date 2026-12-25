// Speaking and listening.

import { castVoices, sentences } from './voices.js';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const canRecognise = Boolean(Recognition);
export const canRecord = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

export const canSpeak = 'speechSynthesis' in window;

// The interviewers available on this computer. Browsers load voices late, so this can be
// empty at first; onVoices calls back once they arrive.
export const interviewers = () => (canSpeak ? castVoices(speechSynthesis.getVoices()) : []);
export const interviewer = (id) => {
  const cast = interviewers();
  return cast.find((c) => c.id === id) ?? cast[0] ?? null;
};
export function onVoices(fn) {
  if (!canSpeak) return () => {};
  speechSynthesis.addEventListener('voiceschanged', fn);
  return () => speechSynthesis.removeEventListener('voiceschanged', fn);
}

let current = null; // the speech in progress: { utterances, timer }
let interruptedAt = -Infinity;

export function hush() {
  if (!canSpeak) return;
  clearTimeout(current?.timer);
  current = null;
  if (speechSynthesis.speaking || speechSynthesis.pending) interruptedAt = performance.now();
  speechSynthesis.cancel();
}

// Reads text aloud. onend(played) says whether anything was heard; it is not called if
// something else interrupts. Browsers sometimes swallow speech without an error, so if
// nothing starts it tries once more before giving up.
export function speak(text, characterId, onend, retry = true) {
  if (!canSpeak) return;
  hush();
  const character = interviewer(characterId);
  let played = false;
  // Kept on `mine`, because Chrome can drop an utterance that nothing refers to.
  const mine = { utterances: sentences(text).map((part) => new SpeechSynthesisUtterance(part)) };
  if (!mine.utterances.length) return;
  current = mine;

  const finish = () => {
    if (current !== mine) return;
    clearTimeout(mine.timer);
    current = null;
    if (played || !retry) onend?.(played);
    else { interruptedAt = performance.now(); speak(text, characterId, onend, false); }
  };
  for (const u of mine.utterances) {
    u.lang = character?.voice.lang ?? 'en-US';
    if (character) Object.assign(u, { voice: character.voice, rate: character.rate, pitch: character.pitch });
    u.onstart = () => { played = true; clearTimeout(mine.timer); };
    u.onerror = finish;
  }
  mine.utterances.at(-1).onend = finish;

  const start = () => {
    speechSynthesis.resume(); // Chrome can be left paused by an earlier page
    mine.utterances.forEach((u) => speechSynthesis.speak(u));
    // Voices on this computer start in well under a second; online ones can take longer.
    mine.timer = setTimeout(finish, character?.voice.localService ? 1500 : 4000);
  };
  // Straight after an interruption, Safari swallows the next sentence, so leave a gap.
  const gap = interruptedAt + 200 - performance.now();
  if (gap > 0) mine.timer = setTimeout(start, gap); else start();
}

// Some browsers allow speech only after it has been used during a click. Questions arrive a
// few seconds after the click on Start, so this says nothing, silently, during the click.
// Chrome does not need it, and there it can swallow the first question.
export function allowSpeech() {
  if (!canSpeak || window.chrome) return;
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  speechSynthesis.speak(u);
}

const MIC_ERRORS = {
  NotAllowedError: 'Microphone access is blocked. Allow it in your browser\u2019s address bar, or type your answer.',
  NotFoundError: 'No microphone found. You can type your answer instead.',
  'not-allowed': 'Speech recognition is blocked in this browser. You can type your answer.',
  'service-not-allowed': 'Speech recognition is unavailable here. You can type your answer.',
  network: 'Speech recognition lost its connection. Your words so far are kept.',
};

const openMic = () => navigator.mediaDevices.getUserMedia({ audio: true }).catch((e) => {
  throw new Error(MIC_ERRORS[e.name] ?? 'Could not start the microphone. You can type your answer.');
});

// Asks for permission ahead of time, then lets go of the microphone.
export async function checkMic() {
  (await openMic()).getTracks().forEach((t) => t.stop());
}

// Records audio for playback and, where supported, transcribes live.
export class Listener {
  constructor({ onText, onLevel, onError }) {
    Object.assign(this, { onText, onLevel, onError });
    this.active = false;
    this.final = '';
  }

  async start() {
    this.stream = await openMic();
    if (this.cancelled) { this.#release(); return; }
    this.active = true;
    this.startedAt = Date.now();

    this.chunks = [];
    this.recorder = new MediaRecorder(this.stream);
    this.recorder.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
    this.recorder.start();

    this.#meter();
    if (Recognition) this.#recognise();
  }

  #recognise() {
    const rec = new Recognition();
    this.recognition = rec;
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = navigator.language?.startsWith('en') ? navigator.language : 'en-US';
    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const piece = event.results[i][0].transcript;
        if (event.results[i].isFinal) this.final += `${piece.trim()} `;
        else interim += piece;
      }
      this.interim = interim;
      this.onText((this.final + interim).trim());
    };
    rec.onerror = (event) => {
      if (MIC_ERRORS[event.error]) { this.recognitionFailed = true; this.onError(MIC_ERRORS[event.error]); }
    };
    // Browsers end recognition after a pause. Carry on until the person stops.
    rec.onend = () => {
      this.recognitionEnded?.();
      if (!this.active || this.recognitionFailed) return;
      if (this.interim) { this.final += `${this.interim.trim()} `; this.interim = ''; }
      setTimeout(() => { if (this.active) try { rec.start(); } catch { /* already running */ } }, 150);
    };
    rec.start();
  }

  #meter() {
    this.audio = new AudioContext();
    const analyser = this.audio.createAnalyser();
    analyser.fftSize = 512;
    this.audio.createMediaStreamSource(this.stream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    this.meterTimer = setInterval(() => {
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const s of samples) sum += ((s - 128) / 128) ** 2;
      this.onLevel(Math.min(1, Math.sqrt(sum / samples.length) * 5));
    }, 60);
  }

  get seconds() { return this.startedAt ? (Date.now() - this.startedAt) / 1000 : 0; }

  // Stops and resolves { blob, seconds, text } once the last words have arrived.
  async stop() {
    const seconds = this.seconds;
    this.active = false;
    const recognised = this.recognition && !this.recognitionFailed && new Promise((resolve) => {
      this.recognitionEnded = resolve;
      setTimeout(resolve, 1500);
      this.recognition.stop();
    });
    const recorded = new Promise((resolve) => { this.recorder.onstop = resolve; this.recorder.stop(); });
    await Promise.all([recognised, recorded]);
    const blob = new Blob(this.chunks, { type: this.recorder.mimeType });
    this.#release();
    return { blob, seconds, text: (this.final + (this.interim ?? '')).trim() };
  }

  // Drops everything, for when the person leaves the page mid-recording.
  cancel() {
    this.cancelled = true;
    this.active = false;
    this.onText = () => {};
    this.recognition?.abort();
    this.#release();
  }

  #release() {
    clearInterval(this.meterTimer);
    this.stream?.getTracks().forEach((t) => t.stop());
    if (this.audio?.state !== 'closed') this.audio?.close();
  }
}
