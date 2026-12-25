// Every browser file must parse as a module. `node --check file.js` is not enough: it can
// pass files that browsers reject, and one bad file leaves the page blank.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../frontend/web/js/', import.meta.url);
for (const file of readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.js'))) {
  test(`${file} parses`, () => {
    const input = readFileSync(new URL(file.replaceAll('\\', '/'), root));
    const run = spawnSync(process.execPath, ['--input-type=module', '--check'], { input, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
  });
}
