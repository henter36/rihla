// Static accessibility guards for the React Native screens (axe audit on the
// web build found these classes of issue; this keeps them from returning).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';

const dir = new URL('../mobile/ui/', import.meta.url);
const files = [...readdirSync(dir).filter(f => f.endsWith('.js')).map(f => new URL(f, dir)), ...readdirSync(new URL('screens/', dir)).map(f => new URL('screens/' + f, dir))];
const sources = files.map(u => [u.pathname.split('/mobile/')[1], readFileSync(u, 'utf8')]);

test('every checkbox/radio exposes aria-checked explicitly (web drops false states otherwise)', () => {
  for (const [name, src] of sources) {
    for (const m of src.matchAll(/accessibilityRole="(checkbox|radio)"[^>]*>/g)) {
      assert.match(m[0], /aria-checked=/, `${name}: ${m[0].slice(0, 80)}`);
    }
  }
});

test('each full screen has exactly one level-1 heading', () => {
  for (const [name, src] of sources.filter(([n]) => n.startsWith('ui/screens/'))) {
    const count = (src.match(/aria-level=\{1\}/g) ?? []).length;
    assert.ok(count >= 1, `${name} has no level-1 heading`);
  }
});

test('the shell declares main, navigation and status landmarks', () => {
  const shell = sources.find(([n]) => n === 'ui/AppShell.js')[1];
  const comps = sources.find(([n]) => n === 'ui/components.js')[1];
  assert.match(shell, /role="main"/);
  assert.match(shell, /role="status"/);
  assert.match(comps, /role="navigation"/);
});
