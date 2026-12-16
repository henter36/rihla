import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const ta = require('../mobile/ui/trips-actions.cjs');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('trips actions: each contract kind opens where it is done', () => {
  assert.deepEqual(ta.planAction({kind: 'link_confirmation', target: {inboxItemId: 'in1'}}), {open: 'inbox_review', inboxItemId: 'in1'});
  assert.deepEqual(ta.planAction({kind: 'book_activity', target: {activityId: 'a1'}}), {open: 'activity', activityId: 'a1'});
  assert.deepEqual(ta.planAction({kind: 'fill_gap', target: {dayId: 'd2'}}), {open: 'day', dayId: 'd2'});
  assert.deepEqual(ta.planAction({kind: 'review_route', target: {dayId: 'd3'}}), {open: 'recheck', dayId: 'd3'});
  assert.deepEqual(ta.planAction({kind: 'resolve_conflict', target: {dayId: 'd1', activityId: 'a9'}}), {open: 'activity', activityId: 'a9'});
  assert.deepEqual(ta.planAction({kind: 'resolve_conflict', target: {dayId: 'd1'}}), {open: 'day', dayId: 'd1'});
});

test('trips actions: a missing target falls back to the program or the account, never to nothing', () => {
  assert.deepEqual(ta.planAction({kind: 'link_confirmation', target: {}}), {open: 'account'});
  assert.deepEqual(ta.planAction({kind: 'book_activity', target: {}}), {open: 'program'});
  assert.deepEqual(ta.planAction({kind: 'fill_gap'}), {open: 'day', dayId: null});
  assert.deepEqual(ta.planAction({kind: 'unknown_kind'}), {open: 'program'});
});

test('trips actions: «أكمل الحجز» opens the first activity still to book', () => {
  const actions = [
    {kind: 'fill_gap', target: {dayId: 'd1'}},
    {kind: 'book_activity', target: {activityId: 'a2'}},
    {kind: 'book_activity', target: {activityId: 'a3'}},
  ];
  assert.deepEqual(ta.planAction({kind: 'book_all', target: {}}, {actions}), {open: 'activity', activityId: 'a2'});
  assert.deepEqual(ta.planAction({kind: 'book_all', target: {}}, {actions: []}), {open: 'program'});
});

test('trips actions: offline, reading still works and what needs the server says so', () => {
  const offline = {offline: true};
  assert.deepEqual(ta.planAction({kind: 'link_confirmation', target: {inboxItemId: 'in1'}}, offline), {note: ta.NEEDS_SERVER});
  assert.deepEqual(ta.planAction({kind: 'book_activity', target: {activityId: 'a1'}}, offline), {note: ta.NEEDS_SERVER});
  assert.deepEqual(ta.planAction({kind: 'review_route', target: {dayId: 'd3'}}, offline), {open: 'day', dayId: 'd3'});
  assert.deepEqual(ta.planAction({kind: 'resolve_conflict', target: {dayId: 'd1', activityId: 'a9'}}, offline), {open: 'day', dayId: 'd1'});
  assert.deepEqual(ta.planAction({kind: 'fill_gap', target: {dayId: 'd2'}}, offline), {open: 'day', dayId: 'd2'});
});

test('trips actions: «رحلاتي» receives a working handler, no longer null', () => {
  const shell = read('mobile/ui/AppShell.js');
  assert.doesNotMatch(shell, /onAction=\{null\}/);
  assert.match(shell, /<TripsArea [^\n]*\{\.\.\.tripActions\(offline,data\.focus,runAction,openFlexible,fixture\)\}/);
  assert.match(shell, /onAction:focus\?runAction:null/);
  assert.match(shell, /ta\.planAction\(action,/);
});

test('findDay and runPlan pick the day and the single handler', () => {
  const {findDay, runPlan} = require('../mobile/ui/trips-actions.cjs');
  assert.equal(findDay({days: [{id: 'd1'}, {id: 'd2'}]}, 'd2'), 'd2');
  assert.equal(findDay({days: [{id: 'd1'}]}, 'dx'), null);
  assert.equal(findDay(null, 'd1'), null);
  assert.equal(findDay({days: [{id: 'd1'}]}, null), null);
  const calls = [];
  const h = {note: p => calls.push(['note', p.note]), day: (p, t) => calls.push(['day', p.dayId, t]), program: (_p, t) => calls.push(['program', t])};
  runPlan({note: 'x'}, h, 't1');
  runPlan({open: 'day', dayId: 'd1'}, h, 't1');
  runPlan({open: 'unknown'}, h, 't1');
  assert.deepEqual(calls, [['note', 'x'], ['day', 'd1', 't1'], ['program', 't1']]);
});
