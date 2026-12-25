// Applying suggested edits to the resume text. Pure functions, no DOM.

const BULLET_ONLY = /^[ \t]*[•●▪–—*-]?[ \t]*(?:\n|$)/gm;

// Returns the new text, or null if the text the edit refers to is no longer there.
export function applyEdit(text, edit) {
  if (edit.action === 'add') {
    const at = edit.after ? text.indexOf(edit.after) : -1;
    if (at < 0) return `${text.trimEnd()}\n${edit.text}`;
    const lineStart = text.lastIndexOf('\n', at) + 1;
    const lineEnd = text.indexOf('\n', at + edit.after.length);
    const cut = lineEnd < 0 ? text.length : lineEnd;
    const bullet = text.slice(lineStart).match(/^[ \t]*[•●▪–—*-][ \t]*/)?.[0] ?? '';
    return `${text.slice(0, cut)}\n${bullet}${edit.text}${text.slice(cut)}`;
  }
  const at = text.indexOf(edit.original);
  if (at < 0) return null;
  const before = text.slice(0, at);
  const after = text.slice(at + edit.original.length);
  if (edit.action === 'modify') return before + edit.text + after;
  return (before + after).replace(BULLET_ONLY, '').trimEnd(); // no empty bullet left behind
}

// Rebuilds the resume from the checked version plus every applied edit. Additions go
// first, while the lines they are placed after still read as they did.
export function rebuild(base, edits) {
  const applied = edits.filter((e) => e.state === 'applied');
  const ordered = [...applied.filter((e) => e.action === 'add'), ...applied.filter((e) => e.action !== 'add')];
  return ordered.reduce((text, edit) => (text === null ? null : applyEdit(text, edit)), base);
}

// Blanks start with a small letter, which tells them apart from text like [GitHub].
export const blanks = (text) => text.match(/\[[a-z][^\]\n]*\]/g) ?? [];

// Edits that are safe to apply together: nothing to fill in and nothing to verify.
export const isReady = (edit) => edit.state === 'open' && !edit.verify && blanks(edit.text).length === 0;
