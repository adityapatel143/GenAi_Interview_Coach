// The camera: preview, recording, and measuring face position inside the browser.
// Video is held in memory only. Nothing in this file sends a picture anywhere.

import { summariseCamera } from './camera-metrics.js';

// Pinned on purpose: later versions of MediaPipe report usage metrics to Google.
const MEDIAPIPE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21';
const MODELS = 'https://storage.googleapis.com/mediapipe-models';

export const canFilm = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

const platform = navigator.userAgentData?.platform ?? navigator.platform ?? '';
const SETTINGS = /mac/i.test(platform)
  ? 'System Settings, Privacy & Security, Camera'
  : /win/i.test(platform) ? 'Settings, Privacy & security, Camera' : 'your system settings';

function explain(error) {
  switch (error.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return `The camera is blocked. Allow it in the browser's address bar, and check that your browser is allowed in ${SETTINGS}.`;
    case 'NotFoundError':
      return 'No camera was found. You can carry on without it.';
    case 'NotReadableError': // Windows lets only one app use some cameras at a time.
    case 'AbortError':
      return 'The camera is in use by another app, such as Zoom or Teams. Close it there and try again.';
    default:
      return 'The camera could not start. You can carry on without it.';
  }
}

// MP4 first: it opens in QuickTime on a Mac and in the Windows player. Browsers that
// cannot record it, such as Firefox, use WebM.
const FORMATS = [
  'video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4',
];

function startRecorder(stream, chunks) {
  for (const mimeType of FORMATS.filter((f) => MediaRecorder.isTypeSupported(f))) {
    try {
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 1_000_000 });
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      recorder.start(1000);
      return recorder;
    } catch { /* listed as supported, but this machine cannot encode it: try the next */ }
  }
  return null;
}

let loading = null;
// Loads the face and pose models once, the first time a camera is switched on.
function loadDetectors() {
  loading ??= (async () => {
    const { FaceLandmarker, FilesetResolver, PoseLandmarker } = await import(`${MEDIAPIPE}/vision_bundle.mjs`);
    const files = await FilesetResolver.forVisionTasks(`${MEDIAPIPE}/wasm`);
    // The CPU gives the same result on every Mac and PC; graphics drivers vary.
    const options = (path) => ({ baseOptions: { modelAssetPath: `${MODELS}/${path}`, delegate: 'CPU' }, runningMode: 'VIDEO' });
    const [face, pose] = await Promise.all([
      FaceLandmarker.createFromOptions(files, {
        ...options('face_landmarker/face_landmarker/float16/1/face_landmarker.task'),
        numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
      }),
      PoseLandmarker.createFromOptions(files, options('pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task')),
    ]);
    return { face, pose };
  })().catch((error) => { loading = null; throw error; });
  return loading;
}

const degrees = (radians) => (radians * 180) / Math.PI;

function readFace(result) {
  const points = result.faceLandmarks?.[0];
  const matrix = result.facialTransformationMatrixes?.[0]?.data;
  if (!points || !matrix) return { face: false };
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const look = Object.fromEntries((result.faceBlendshapes?.[0]?.categories ?? []).map((c) => [c.categoryName, c.score]));
  const eye = (name) => look[name] ?? 0;
  // Positive is towards the right and top of the unmirrored picture, for head and eyes alike.
  const eyesX = (eye('eyeLookOutLeft') + eye('eyeLookInRight') - eye('eyeLookInLeft') - eye('eyeLookOutRight')) / 2;
  const eyesY = (eye('eyeLookUpLeft') + eye('eyeLookUpRight') - eye('eyeLookDownLeft') - eye('eyeLookDownRight')) / 2;
  return {
    face: true,
    yaw: degrees(Math.atan2(matrix[8], matrix[10])) + 25 * eyesX,
    pitch: degrees(Math.atan2(matrix[9], Math.hypot(matrix[8], matrix[10]))) + 15 * eyesY,
    roll: degrees(Math.atan2(matrix[1], matrix[0])),
    x: (left + right) / 2, y: (top + bottom) / 2, size: bottom - top,
  };
}

function readShoulders(result, aspect) {
  const [a, b] = [result.landmarks?.[0]?.[12], result.landmarks?.[0]?.[11]];
  if (!a || !b || Math.min(a.visibility ?? 1, b.visibility ?? 1) < 0.6) return null;
  return degrees(Math.atan2(b.y - a.y, (b.x - a.x) * aspect));
}

export class Camera {
  constructor({ onStatus, onLost }) {
    Object.assign(this, { onStatus, onLost });
    this.preview = document.createElement('video');
    Object.assign(this.preview, { muted: true, playsInline: true, autoplay: true });
    this.preview.setAttribute('aria-label', 'Your camera preview');
  }

  // Asks for permission and starts the preview. Throws an Error worth showing.
  async open() {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 }, facingMode: 'user' },
      });
    } catch (error) { throw new Error(explain(error)); }
    if (this.closed) { this.close(); return; }
    this.stream.getVideoTracks()[0].onended = () => { if (!this.closed) { this.close(); this.onLost(); } };
    this.preview.srcObject = this.stream;
    await this.preview.play().catch(() => {});
  }

  // Separate from open(), so nobody waits for a download before they can start.
  async loadTracking() {
    if (this.closed) return;
    this.onStatus('Loading face tracking…');
    try {
      this.detectors = await loadDetectors();
      if (this.closed) return;
      this.#measure(); // the first reading is slow, so take it before the answer starts
      this.onStatus('');
    } catch {
      this.onStatus('Face tracking could not load, so this will only record.');
    }
  }

  startClip(audio) {
    if (this.closed || !this.stream) return;
    const clip = { chunks: [], samples: [], frames: [], startedAt: performance.now() };
    const tracks = [...this.stream.getVideoTracks(), ...audio.getAudioTracks()];
    clip.recorder = startRecorder(new MediaStream(tracks), clip.chunks);
    if (!clip.recorder) { this.onStatus('This browser cannot record video.'); return; }
    this.clip = clip;
    this.#loop(clip);
  }

  // Resolves { blob, seconds, frames, report }, or null if nothing was recorded.
  async stopClip() {
    const { clip } = this;
    if (!clip) return null;
    this.clip = null;
    clearTimeout(clip.timer);
    const seconds = (performance.now() - clip.startedAt) / 1000;
    await new Promise((resolve) => {
      clip.recorder.onstop = resolve;
      setTimeout(resolve, 3000);
      if (clip.recorder.state === 'inactive') resolve(); else clip.recorder.stop();
    });
    const blob = new Blob(clip.chunks, { type: clip.recorder.mimeType });
    return blob.size ? { blob, seconds, frames: clip.frames, report: summariseCamera(clip.samples) } : null;
  }

  close() {
    this.closed = true;
    if (this.clip) { clearTimeout(this.clip.timer); if (this.clip.recorder.state !== 'inactive') this.clip.recorder.stop(); }
    this.clip = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.preview.srcObject = null;
  }

  // Measures about three times a second, and less often on slower computers.
  #loop(clip) {
    if (this.clip !== clip) return;
    const began = performance.now();
    const t = (began - clip.startedAt) / 1000;
    const sample = this.#measure();
    if (sample) clip.samples.push({ t, ...sample });
    this.#keepFrame(clip, t);
    clip.timer = setTimeout(() => this.#loop(clip), Math.max(300, (performance.now() - began) * 3));
  }

  #measure() {
    const video = this.preview;
    if (!this.detectors || video.readyState < 2 || !video.videoWidth) return null;
    try {
      const now = performance.now();
      const face = readFace(this.detectors.face.detectForVideo(video, now));
      const shoulders = readShoulders(this.detectors.pose.detectForVideo(video, now), video.videoWidth / video.videoHeight);
      return { ...face, shoulders, light: this.#light() };
    } catch { return null; }
  }

  #draw(width, height) {
    this.canvas ??= document.createElement('canvas');
    Object.assign(this.canvas, { width, height });
    const context = this.canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(this.preview, 0, 0, width, height);
    return context;
  }

  #light() {
    const { data } = this.#draw(32, 24).getImageData(0, 0, 32, 24);
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    return sum / (data.length / 4);
  }

  // A few small stills, sent only if the person later asks for AI comments. When there are
  // many, every second one is dropped and the spacing doubles.
  #keepFrame(clip, t) {
    clip.every ??= 1;
    if (this.preview.readyState < 2 || t < (clip.nextFrame ?? 0.5)) return;
    const { videoWidth, videoHeight } = this.preview;
    const scale = Math.min(1, 512 / Math.max(videoWidth, videoHeight));
    this.#draw(Math.round(videoWidth * scale), Math.round(videoHeight * scale));
    clip.frames.push(this.canvas.toDataURL('image/jpeg', 0.7));
    if (clip.frames.length > 24) { clip.frames = clip.frames.filter((_, i) => i % 2 === 0); clip.every *= 2; }
    clip.nextFrame = t + clip.every;
  }
}
