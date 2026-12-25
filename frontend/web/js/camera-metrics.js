// Turns face positions sampled during an answer into plain observations.
// Pure functions: no camera, no DOM. Nothing here guesses at mood or confidence.
//
// A sample is { t, face, yaw, pitch, roll, x, y, size, shoulders, light }: seconds from the
// start, whether a face was seen, head-plus-eye direction and head tilt in degrees, face
// centre and height as a share of the frame, shoulder slope in degrees (or null), and
// brightness from 0 to 255.

const LIMITS = { yaw: 20, pitch: 18, roll: 15, shoulders: 8, dim: 55, far: 0.18, close: 0.7 };
const MIN_RUN = 1.5; // seconds before something counts as a moment
const MAX_GAP = 1.1; // seconds a run may be interrupted, for example by a blink
const MAX_MOMENTS = 8;

export const KINDS = {
  away: 'Looked away',
  gone: 'Face out of view',
  edge: 'Drifted to the edge of the picture',
  tilt: 'Head tilted',
  moved: 'Leaned in or back',
};

const median = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
};
const clamp = (v, limit) => Math.max(-limit, Math.min(limit, v));

function findMoments(samples, test, kind) {
  const runs = [];
  let run = null;
  for (const s of samples) {
    if (!test(s)) continue;
    if (run && s.t - run.end <= MAX_GAP) run.end = s.t;
    else { run = { kind, at: s.t, end: s.t }; runs.push(run); }
  }
  return runs.filter((r) => r.end - r.at >= MIN_RUN)
    .map((r) => ({ kind, at: Math.round(r.at), seconds: Math.round(r.end - r.at) }));
}

// Returns { facing, moments, notes }, or null when there is too little to go on.
export function summariseCamera(samples) {
  const seen = samples.filter((s) => s.face);
  if (samples.length < 6 || samples.at(-1).t - samples[0].t < 3) return null;
  if (seen.length < samples.length * 0.2) {
    return { facing: null, moments: [], notes: ['Your face was hardly visible, so there is nothing to measure. Check the camera angle and the light.'] };
  }

  // Screens sit off to one side for many people, so measure from their usual direction.
  const home = { yaw: clamp(median(seen.map((s) => s.yaw)), 15), pitch: clamp(median(seen.map((s) => s.pitch)), 20) };
  const size = median(seen.map((s) => s.size));
  const away = (s) => s.face && (Math.abs(s.yaw - home.yaw) > LIMITS.yaw || Math.abs(s.pitch - home.pitch) > LIMITS.pitch);
  const edge = (s) => s.face && (s.x < 0.2 || s.x > 0.8 || s.y < 0.15 || s.y > 0.85);

  const facing = Math.round((100 * seen.filter((s) => !away(s)).length) / samples.length);
  const moments = [
    ...findMoments(samples, away, 'away'),
    ...findMoments(samples, (s) => !s.face, 'gone'),
    ...findMoments(samples, edge, 'edge'),
    ...findMoments(samples, (s) => s.face && Math.abs(s.roll) > LIMITS.roll, 'tilt'),
    ...findMoments(samples, (s) => s.face && (s.size > size * 1.4 || s.size < size * 0.65), 'moved'),
  ].sort((a, b) => b.seconds - a.seconds).slice(0, MAX_MOMENTS).sort((a, b) => a.at - b.at);

  const notes = [];
  if (facing >= 85) notes.push('You kept facing the screen, which reads as engaged on a video call.');
  else if (facing < 65) notes.push('You looked away a lot. A glance to think is fine; come back to the screen to finish the point.');
  const x = median(seen.map((s) => s.x));
  const y = median(seen.map((s) => s.y));
  if (size > LIMITS.close) notes.push('You sat very close. Move back until your head and shoulders fit.');
  else if (size < LIMITS.far) notes.push('You sat far from the camera. Move closer so your face is easy to read.');
  if (x < 0.33 || x > 0.67) notes.push('You sat off to one side. Centre yourself in the picture.');
  if (y > 0.65) notes.push('Your face was low in the picture. Tilt the screen down or sit up.');
  if (median(samples.map((s) => s.light)) < LIMITS.dim) notes.push('The picture was dark. Face a window or a lamp.');
  const slopes = seen.map((s) => s.shoulders).filter((v) => typeof v === 'number');
  if (slopes.length >= 5 && Math.abs(median(slopes)) > LIMITS.shoulders) notes.push('Your shoulders were uneven, as if leaning on one arm. Sit square to the camera.');
  if (!notes.length) notes.push('Framing, light and posture all looked fine.');
  return { facing, moments, notes };
}

// Evenly spaced picks, first and last included.
export function pick(list, n) {
  if (list.length <= n) return [...list];
  return Array.from({ length: n }, (_, i) => list[Math.round((i * (list.length - 1)) / (n - 1))]);
}
