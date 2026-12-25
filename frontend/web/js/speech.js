// Speaking and listening.

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const canRecognise = Boolean(Recognition);
export const canRecord = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

export function speak(text, onend) {
  if (!window.speechSynthesis) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en';
  u.rate = 0.96;
  if (onend) u.onend = onend;
  speechSynthesis.speak(u);
}
export const hush = () => window.speechSynthesis?.cancel();

const MIC_ERRORS = {
  NotAllowedError: 'Microphone access is blocked. Allow it in your browser\u2019s address bar, or type your answer.',
  NotFoundError: 'No microphone found. You can type your answer instead.',
  'not-allowed': 'Speech recognition is blocked in this browser. You can type your answer.',
  'service-not-allowed': 'Speech recognition is unavailable here. You can type your answer.',
  network: 'Speech recognition lost its connection. Your words so far are kept.',
};

// Records audio for playback and, where supported, transcribes live.
export class Listener {
  constructor({ onText, onLevel, onError }) {
    Object.assign(this, { onText, onLevel, onError });
    this.active = false;
    this.final = '';
  }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch((e) => {
      throw new Error(MIC_ERRORS[e.name] ?? 'Could not start the microphone. You can type your answer.');
    });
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
