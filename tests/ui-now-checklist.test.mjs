import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const cm = require('../mobile/ui/checklist-model.cjs');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const groups = [
  {id: 'this_week', label: 'هذا الأسبوع', items: [
    {id: 'passport', title: 'جواز السفر', done: false},
    {id: 'insurance', title: 'التأمين', done: true},
  ]},
];

test('checklist: a tick is kept per trip and read back after the app reopens', () => {
  let text = '';
  text = cm.writeCheck(text, 't1', 'passport', true);
  assert.deepEqual(cm.readChecks(text, 't1'), {passport: true});
  // Another trip on the same account does not see it.
  assert.deepEqual(cm.readChecks(text, 't2'), {});
  text = cm.writeCheck(text, 't2', 'visa', true);
  assert.deepEqual(cm.readChecks(text, 't1'), {passport: true});
  assert.deepEqual(cm.readChecks(text, 't2'), {visa: true});
});

test('checklist: unticking removes the entry, and an empty trip leaves nothing behind', () => {
  let text = cm.writeCheck('', 't1', 'passport', true);
  text = cm.writeCheck(text, 't1', 'passport', false);
  assert.deepEqual(cm.readChecks(text, 't1'), {});
  assert.deepEqual(JSON.parse(text), {});
});

test('checklist: damaged or foreign storage reads as nothing ticked', () => {
  for (const bad of [null, undefined, '', 'not json', '[1,2]', '{"t1":[true]}', '{"t1":{"passport":"yes"}}'])
    assert.deepEqual(cm.readChecks(bad, 't1'), {});
  // A damaged file is replaced, not merged into.
  assert.deepEqual(cm.readChecks(cm.writeCheck('not json', 't1', 'a', true), 't1'), {a: true});
});

test('checklist: device ticks apply on top of the server, and a server «done» stays done and locked', () => {
  const view = cm.applyChecks(groups, {passport: true});
  assert.equal(view[0].items[0].done, true);
  assert.equal(view[0].items[0].fixed, false);
  const server = cm.applyChecks(groups, {});
  assert.equal(server[0].items[1].done, true);
  assert.equal(server[0].items[1].fixed, true);
  // Nothing on the device can undo what the server reports.
  assert.equal(cm.applyChecks(groups, {insurance: false})[0].items[1].done, true);
});

test('checklist: the Now screen keeps no ticks of its own; the shell stores them per account', () => {
  const now = read('mobile/ui/screens/NowScreen.js');
  assert.doesNotMatch(now, /useState/);
  assert.match(now, /cm\.applyChecks\(view\.groups,checks\)/);
  const shell = read('mobile/ui/AppShell.js');
  assert.match(shell, /store\?\.saveChecks\?\.\(next\)/);
  assert.match(shell, /checklistProps\(data\.focus,checksText,toggleCheck\)/);
  assert.match(shell, /cm\.readChecks\(checksText,focus\.id\)/);
  assert.match(shell, /toggleCheck\(focus\.id,itemId,done\)/);
  const store = read('mobile/ui/offline-store.js');
  assert.match(store, /loadChecks: \(\) => readText\(key, 'checks'\)/);
  // Signing out of the device session removes the ticks with the rest of the account's files.
  assert.match(store, /remove\(key, 'checks'\)/);
});
