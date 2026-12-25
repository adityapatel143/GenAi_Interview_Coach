// Run with: node --test tests/*.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyEdit, blanks, isReady, rebuild } from '../frontend/web/js/edits.js';

const CV = 'Asha\n• Worked on tools\n• Likes chess\nSkills: Python';
const edit = (action, fields) => ({ action, original: '', after: '', text: '', state: 'applied', verify: false, ...fields });

test('changes, removes and adds in place', () => {
  assert.equal(applyEdit(CV, edit('modify', { original: 'Worked on tools', text: 'Built $& tools' })), 'Asha\n• Built $& tools\n• Likes chess\nSkills: Python');
  assert.equal(applyEdit(CV, edit('remove', { original: 'Likes chess' })), 'Asha\n• Worked on tools\nSkills: Python');
  assert.equal(applyEdit(CV, edit('add', { after: 'Worked on tools', text: 'Led X' })), 'Asha\n• Worked on tools\n• Led X\n• Likes chess\nSkills: Python');
  assert.equal(applyEdit(CV, edit('add', { text: 'AWS' })), `${CV}\nAWS`);
});

test('says so when the line is gone', () => {
  assert.equal(applyEdit(CV, edit('modify', { original: 'gone', text: 'x' })), null);
});

test('an addition survives a change to the line it follows, in any order', () => {
  const change = edit('modify', { original: 'Worked on tools', text: 'Built tools' });
  const add = edit('add', { after: 'Worked on tools', text: 'Led X' });
  const want = 'Asha\n• Built tools\n• Led X\n• Likes chess\nSkills: Python';
  assert.equal(rebuild(CV, [change, add]), want);
  assert.equal(rebuild(CV, [add, change]), want);
});

test('undoing an edit restores the text', () => {
  assert.equal(rebuild(CV, [edit('remove', { original: 'Likes chess', state: 'open' })]), CV);
});

test('only complete edits that need no checking are ready', () => {
  assert.deepEqual(blanks('Cut time by [number]% with [tool]'), ['[number]', '[tool]']);
  assert.ok(isReady(edit('modify', { text: 'x', state: 'open' })));
  assert.ok(!isReady(edit('modify', { text: '[x]', state: 'open' })));
  assert.ok(!isReady(edit('add', { text: 'x', state: 'open', verify: true })));
});
