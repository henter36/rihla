// «رحلاتي» with no trip (#411 P0): only ways in that work now, named as the v28 doors (owner, 14 Dec).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const require = createRequire(import.meta.url);
const vm = require('../mobile/ui/view-models.cjs');

test('plan and forward a booking, in that order, when both work', () => {
  const e = vm.emptyEntries({canPlan: true, canForward: true});
  assert.deepEqual(e.map(x => x.id), ['plan', 'booking']);
  assert.equal(e[0].title, 'لديّ وجهة');
  assert.equal(e[1].title, 'لديّ حجوزات');
  assert.ok(e.every(x => x.hint));
});

test('offline: no planning entry; nothing offered that cannot be done', () => {
  assert.deepEqual(vm.emptyEntries({canPlan: false, canForward: true}).map(x => x.id), ['booking']);
  assert.deepEqual(vm.emptyEntries({}), []);
});

test('«استكشف» is its own tab, not an empty-list entry', () => {
  assert.ok(!vm.emptyEntries({canPlan: true, canForward: true}).some(x => /استكشف/.test(x.title)));
});

test('the screen uses the entries and the shell sends «لديّ حجوزات» to «حسابي»', () => {
  const screen = readFileSync(new URL('../mobile/ui/screens/TripsScreen.js', import.meta.url), 'utf8');
  assert.match(screen, /vm\.emptyEntries\(/);
  assert.match(screen, /onStart&&!view\.empty&&<View style=\{s\.section\}>/);
  const shell = readFileSync(new URL('../mobile/ui/AppShell.js', import.meta.url), 'utf8');
  assert.match(shell, /onForward=\{\(\)=>setDest\('account'\)\}/);
});
