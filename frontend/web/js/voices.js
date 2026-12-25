// Interviewer characters, matched to the voices this computer already has. Pure functions.
//
// Every system and browser ships different voices, so each character lists the ones that
// suit it, best first: macOS, then Microsoft (Windows and Edge), then Chrome's own. A
// character with no suitable voice is left out rather than given someone else's.

export const CHARACTERS = [
  { id: 'maya', name: 'Maya', manner: 'Warm and encouraging', rate: 0.95, pitch: 1.03,
    voices: ['Ava', 'Samantha', 'Allison', 'Zoe', 'Aria', 'Jenny', 'Michelle', 'Zira', 'Google US English'] },
  { id: 'james', name: 'James', manner: 'Calm and formal', rate: 0.92, pitch: 0.97,
    voices: ['Daniel', 'Oliver', 'Arthur', 'Ryan', 'Thomas', 'George', 'Google UK English Male', 'David'] },
  { id: 'priya', name: 'Priya', manner: 'Clear and thoughtful', rate: 0.95, pitch: 1,
    voices: ['Veena', 'Isha', 'Tara', 'Neerja', 'Heera'] },
  { id: 'arjun', name: 'Arjun', manner: 'Steady and precise', rate: 0.95, pitch: 1,
    voices: ['Rishi', 'Aman', 'Prabhat', 'Ravi'] },
  { id: 'chloe', name: 'Chloe', manner: 'Friendly and lively', rate: 1.02, pitch: 1.03,
    voices: ['Karen', 'Matilda', 'Natasha', 'Catherine', 'Sonia', 'Libby', 'Google UK English Female'] },
  { id: 'nora', name: 'Nora', manner: 'Gentle and patient', rate: 0.92, pitch: 1,
    voices: ['Moira', 'Fiona', 'Emily', 'Tessa', 'Leah', 'Hazel', 'Susan'] },
  { id: 'alex', name: 'Alex', manner: 'Brisk and direct', rate: 1.06, pitch: 1,
    voices: ['Evan', 'Nathan', 'Aaron', 'Alex', 'Tom', 'Guy', 'Andrew', 'Mark', 'David', 'Reed (English (United States))', 'Reed (English (US))'] },
];

const NOVELTY = /albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox/i;

const ACCENTS = { US: 'American', GB: 'British', IN: 'Indian', AU: 'Australian', IE: 'Irish', ZA: 'South African', NZ: 'New Zealand', CA: 'Canadian' };
export const accentOf = (voice) => ACCENTS[voice.lang.replace('_', '-').split('-')[1]?.toUpperCase()] ?? '';

const named = (voice, name) =>
  new RegExp(`(^|\\W)${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\W|$)`, 'i').test(voice.name);

// Returns the characters available here, each with a voice of its own.
export function castVoices(voices) {
  const english = voices.filter((v) => /^en/i.test(v.lang) && !NOVELTY.test(v.name));
  const taken = new Set();
  const cast = [];
  for (const character of CHARACTERS) {
    const voice = character.voices.map((name) => english.find((v) => !taken.has(v) && named(v, name))).find(Boolean);
    if (!voice) continue;
    taken.add(voice);
    cast.push({ ...character, voice, accent: accentOf(voice) });
  }
  // None of the names are known, as on some phones: offer one character with any English voice.
  if (!cast.length && english.length) cast.push({ ...CHARACTERS[0], voice: english[0], accent: accentOf(english[0]) });
  return cast;
}

// Sentences, because Chrome cuts off its online voices after about fifteen seconds.
export const sentences = (text) => text.match(/[^.!?]+(?:[.!?]+(?=\s|$)|[.!?]+|$)/g)?.reduce((out, part) => {
  // Rejoin splits inside things like "Node.js" and "3.5", which have no space after the dot.
  if (out.length && !/^\s/.test(part)) out[out.length - 1] += part; else out.push(part);
  return out;
}, []).map((s) => s.trim()).filter(Boolean) ?? [];
