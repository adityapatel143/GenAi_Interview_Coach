// Run with: node --test tests/*.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pick, summariseCamera } from '../frontend/web/js/camera-metrics.js';

const GOOD = { face: true, yaw: 0, pitch: -5, roll: 0, x: 0.5, y: 0.45, size: 0.4, shoulders: 1, light: 120 };
// Thirty seconds at three samples a second; `change(t)` overrides fields.
const film = (change = () => ({}), seconds = 30) =>
  Array.from({ length: seconds * 3 }, (_, i) => ({ t: i / 3, ...GOOD, ...change(i / 3) }));
const between = (t, a, b) => t >= a && t < b;

test('a steady, well-framed answer has no moments', () => {
  const r = summariseCamera(film());
  assert.equal(r.facing, 100);
  assert.deepEqual(r.moments, []);
  assert.equal(r.notes.length, 1);
});

test('finds when and how long someone looked away, ignoring glances and blinks', () => {
  const r = summariseCamera(film((t) => (between(t, 10, 15) && !between(t, 12, 12.4)) || between(t, 20, 21) ? { yaw: 35 } : {}));
  assert.deepEqual(r.moments, [{ kind: 'away', at: 10, seconds: 5 }]);
  assert.ok(r.facing < 85 && r.facing > 75);
});

test('a screen off to one side is not looking away', () => {
  assert.equal(summariseCamera(film(() => ({ yaw: 14 }))).facing, 100);
});

test('someone turned well away throughout is not treated as facing the screen', () => {
  assert.equal(summariseCamera(film(() => ({ yaw: 50 }))).facing, 0);
});

test('leaving the picture counts against facing and is reported', () => {
  const r = summariseCamera(film((t) => (between(t, 5, 15) ? { face: false, yaw: undefined, size: undefined } : {})));
  assert.equal(r.moments[0].kind, 'gone');
  assert.ok(r.facing < 70 && !r.notes.join().includes('NaN'));
});

test('describes framing, light and posture', () => {
  const notes = summariseCamera(film(() => ({ x: 0.2, size: 0.1, light: 20, shoulders: -14 }))).notes.join(' ');
  for (const word of ['far', 'one side', 'dark', 'shoulders']) assert.match(notes, new RegExp(word));
});

test('says little when there is little to go on', () => {
  assert.equal(summariseCamera([]), null);
  assert.equal(summariseCamera(film(undefined, 2)), null);
  assert.equal(summariseCamera(film(() => ({ face: false }))).facing, null);
});

test('picks evenly spaced frames', () => {
  assert.deepEqual(pick([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 6), [0, 2, 4, 6, 8, 10]);
  assert.deepEqual(pick([1, 2], 6), [1, 2]);
});
