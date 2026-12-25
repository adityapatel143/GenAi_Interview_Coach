// Run with: node --test tests/*.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { castVoices, sentences } from '../frontend/web/js/voices.js';

const v = (name, lang = 'en-US') => ({ name, lang });
const who = (voices) => Object.fromEntries(castVoices(voices).map((c) => [c.id, `${c.voice.name}/${c.accent}`]));

const MAC = [v('Rishi', 'en-IN'), v('Albert'), v('Bubbles'), v('Daniel', 'en-GB'), v('Karen', 'en-AU'), v('Moira', 'en-IE'),
  v('Reed (English (United Kingdom))', 'en-GB'), v('Reed (English (United States))'), v('Samantha'), v('Tessa', 'en-ZA'), v('Zarvox'), v('Thomas', 'fr-FR')];
const WINDOWS_CHROME = [v('Microsoft David - English (United States)'), v('Microsoft Mark - English (United States)'),
  v('Microsoft Zira - English (United States)'), v('Google US English'), v('Google UK English Female', 'en-GB'), v('Google UK English Male', 'en-GB')];
const WINDOWS_FIREFOX = WINDOWS_CHROME.slice(0, 3);
const EDGE = ['Aria', 'Guy'].map((n) => v(`Microsoft ${n} Online (Natural) - English (United States)`)).concat(
  ['Neerja', 'Prabhat'].map((n) => v(`Microsoft ${n} Online (Natural) - English (India)`, 'en-IN')),
  v('Microsoft Ryan Online (Natural) - English (United Kingdom)', 'en-GB'), v('Microsoft Natasha Online (Natural) - English (Australia)', 'en-AU'),
  v('Microsoft Emily Online (Natural) - English (Ireland)', 'en-IE'));

test('Mac: distinct people, honest accents, no novelty voices', () => {
  assert.deepEqual(who(MAC), {
    maya: 'Samantha/American', james: 'Daniel/British', arjun: 'Rishi/Indian', chloe: 'Karen/Australian',
    nora: 'Moira/Irish', alex: 'Reed (English (United States))/American',
  });
});

test('Windows: Chrome, Firefox and Edge each get several people', () => {
  assert.deepEqual(Object.keys(who(WINDOWS_CHROME)), ['maya', 'james', 'chloe', 'alex']);
  assert.deepEqual(Object.keys(who(WINDOWS_FIREFOX)), ['maya', 'james', 'alex']);
  assert.equal(castVoices(EDGE).length, 7);
});

test('nobody shares a voice', () => {
  for (const set of [MAC, WINDOWS_CHROME, WINDOWS_FIREFOX, EDGE]) {
    const voices = castVoices(set).map((c) => c.voice);
    assert.equal(new Set(voices).size, voices.length);
  }
});

test('unknown voices still give one interviewer, and none gives none', () => {
  assert.equal(castVoices([v('English United States', 'en_US')]).length, 1);
  assert.deepEqual(castVoices([v('Zarvox'), v('Anna', 'de-DE')]), []);
});

test('splits long questions into sentences without breaking names or numbers', () => {
  assert.deepEqual(sentences('You use Node.js 3.5 daily. How would you scale it? Explain'), ['You use Node.js 3.5 daily.', 'How would you scale it?', 'Explain']);
  assert.equal(sentences('A? B! C.').join(' '), 'A? B! C.');
  assert.deepEqual(sentences(''), []);
});
