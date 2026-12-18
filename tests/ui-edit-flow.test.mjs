import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import em from '../mobile/ui/edit-model.cjs';
import pe from '../mobile/ui/preview-edits.cjs';
import am from '../mobile/ui/activity-model.cjs';
import {assertSchema} from './contract-response-check.mjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const ex = name => JSON.parse(read(`contracts/examples/current/${name}.json`));
const model = ex('trip-model');

test('examples generated from the real server match the contract', () => {
  const pairs = [...['edit-remove', 'edit-move', 'edit-conflict'].map(n => ['PrivateEditResult', n]), ['RouteReviewTemplate', 'edit-route-template'], ['RouteReviewReady', 'edit-route-ready'], ['RouteReviewBlocked', 'edit-route-blocked'], ['RouteReviewedSave', 'edit-route-saved'], ['PlaceResults', 'edit-places']];
  for (const [schema, name] of pairs) assert.doesNotThrow(() => assertSchema(schema, ex(name)), name);
  // The check bites: an edit result without its status matches no variant.
  const {status, ...broken} = ex('edit-remove');
  assert.throws(() => assertSchema('PrivateEditResult', broken), /union mismatch/);
});

test('impact: remove and move lines use the result model; conflict offers server windows', () => {
  const current = {days: [{id: 'd1', items: [{activityId: 'culture', title: 'Culture'}, {activityId: 'park', title: 'Park'}]}]};
  const rm = em.impactView(ex('edit-remove'), current);
  assert.deepEqual([rm.state, rm.canContinue, rm.days], ['preview', true, 'اليوم 1']);
  assert.equal(rm.lines[0], 'يُحذف «Culture» من اليوم 1 · 13:00');
  assert.equal(em.impactView(ex('edit-move'), null).lines[0], '«Park» ينتقل من اليوم 1 · 10:00 إلى اليوم 1 · 10:30');
  const cf = em.impactView(ex('edit-conflict'), model);
  assert.equal(cf.state, 'conflict');
  assert.match(cf.issues[0].text, /لا يتسع/);
  assert.deepEqual(cf.alternatives, [{start: 600, label: 'بين 10:00 و10:30'}]);
  const blocked = em.impactView({...ex('edit-remove'), issues: [{code: 'X', message: 'سبب', blocking: true}]}, null);
  assert.equal(blocked.canContinue, false);
});

test('route review: every stop needs an explicit place; same-label reuse is offered, never applied', () => {
  const tpl = ex('edit-route-template');
  let sel = em.routeSelection(tpl), chosen = {};
  let v = em.routeView(tpl, sel, chosen);
  assert.equal(v.ready, false);
  assert.equal(v.missing, tpl.days[0].stops.length);
  assert.deepEqual(v.days[0].stops.map(st => st.role), ['البداية', null, 'المبيت']);
  sel = em.changedStop(sel, 0, 0, 'fixture-base', true);
  chosen = {'0:0': {label: 'fixture-base', placeId: 'fixture-base', name: 'الفندق'}};
  v = em.routeView(tpl, sel, chosen);
  assert.equal(v.days[0].stops[0].chosen, 'الفندق');
  const end = v.days[0].stops.at(-1);
  assert.deepEqual([end.chosen, end.reuse], [null, {placeId: 'fixture-base', name: 'الفندق'}], 'offered, not applied');
  assert.equal(v.ready, false);
  sel = em.changedMode(sel, 0, 1, 'transit');
  assert.equal(em.routeView(tpl, sel, chosen).days[0].legs[1].mode, 'transit');
  assert.match(v.days[0].legs[0].window, /^غادر 09:00 · صل قبل 10:00$/);
});

test('review results: ready lists legs; blocked explains in Arabic', () => {
  const ready = em.reviewView(ex('edit-route-ready'), ex('edit-route-template'));
  assert.equal(ready.state, 'ready');
  assert.equal(ready.days[0].title, 'اليوم 1 · السبت 2 يناير');
  assert.equal(ready.days[0].legs[0].text, 'fixture-base ← fixture-park');
  assert.equal(ready.days[0].legs[0].detail, 'مشي 5 د · تصل 09:10 قبل 10:00 بهامش 5 د');
  const blocked = em.reviewView(ex('edit-route-blocked'), null);
  assert.equal(blocked.state, 'blocked');
  assert.match(blocked.issues[0], /المزود/);
  const namedLeg = em.reviewView(ex('edit-route-blocked'), ex('edit-route-template'));
  assert.match(namedLeg.issues[0], /\(fixture-base ← fixture-park\)$/, 'the blocked leg is named');
  assert.match(em.editError({code: 'EDIT_PROTECTED_ACTIVITY'}), /مثبّت/);
  assert.match(em.editError({offline: true}), /لا اتصال/);
  assert.equal(em.editError({message: 'رسالة الخادم'}), 'رسالة الخادم');
});

test('preview stand-in follows the contract and changes nothing before approval', () => {
  const p = pe.preview(model, {kind: 'remove', baseRevision: model.revision, activityId: 'a-cistern'});
  assert.deepEqual(p.change.from, {dayId: 'd2', start: 640});
  const next = pe.apply(model, p.change);
  assert.equal(model.days[1].items.some(i => i.activityId === 'a-cistern'), true, 'original untouched');
  assert.equal(next.days[1].items.some(i => i.activityId === 'a-cistern'), false);
  assertSchema('TripModel', next);
  const tpl = pe.template(next, 'trip-ist');
  assertSchema('RouteReviewTemplate', tpl);
  let sel = em.routeSelection(tpl);
  sel.days.forEach((d, di) => d.stops.forEach((_, si) => { sel = em.changedStop(sel, di, si, 'p' + si, true); }));
  const r = pe.review(sel, tpl);
  assertSchema(r.status === 'route_review_ready' ? 'RouteReviewReady' : 'RouteReviewBlocked', r);
  assertSchema('PlaceResults', pe.places({query: 'آيا صوفيا — إسطنبول'}));
  assert.throws(() => pe.preview(model, {kind: 'remove', baseRevision: 1, activityId: 'a-cistern'}), e => e.code === 'EDIT_REVISION_CONFLICT');
  assert.throws(() => pe.preview(model, {kind: 'remove', baseRevision: model.revision, activityId: 'a-arrive'}), e => e.code === 'EDIT_PROTECTED_ACTIVITY');
  const conflict = pe.preview(model, {kind: 'move', baseRevision: model.revision, activityId: 'a-hagia', dayId: 'd2', start: 650});
  assertSchema('PrivateEditResult', conflict.conflict);
});

test('pinned items cannot be moved or removed from the activity card', () => {
  const pinned = am.activityView({model, dayId: 'd1', itemId: model.days[0].items.find(i => i.activityId === 'a-arrive').id});
  assert.deepEqual(pinned.actions.map(a => a.id), []);
  const free = am.activityView({model, dayId: 'd2', itemId: model.days[1].items.find(i => i.activityId === 'a-hagia').id});
  // Only actions that work today are offered; alternatives and pin return when built.
  assert.deepEqual(free.actions.map(a => a.id), ['move', 'remove']);
});

test('UI wiring: nothing reloads before route-approve; blocked 422 bodies reach the screen', () => {
  const shell = read('mobile/ui/AppShell.js');
  assert.ok(shell.includes('if(!atomic)return source.post(`${proposal(pid)}/route-approve`,body);'));
  assert.ok(shell.includes('if(!atomic)return {reviewId};'), 'ordinary edits still send {reviewId} only');
  assert.ok(shell.includes('onAction={onActivityAction}'));
  const flow = read('mobile/ui/screens/EditFlow.js');
  assert.ok(flow.includes("e.body?.status==='route_review_blocked'"));
  assert.ok(flow.includes('disabled={busy||!routeView.ready}'));
  assert.match(read('mobile/ui/api-source.cjs'), /body: data \?\? null/);
});

test('saved places (#127): pre-selected by ID, shown as confirmed before, changeable; obsolete IDs explained', () => {
  const tpl = ex('edit-route-template');
  tpl.days[0].stops[0] = {...tpl.days[0].stops[0], savedPlaceId: 'fixture-base', savedAt: '2026-12-01T10:00:00Z'};
  assertSchema('RouteReviewTemplate', tpl);
  let sel = em.routeSelection(tpl);
  assert.deepEqual([sel.days[0].stops[0].placeId, sel.days[0].stops[0].confirmed], ['fixture-base', true]);
  assert.deepEqual([sel.days[0].stops[1].placeId, sel.days[0].stops[1].confirmed], ['', false], 'other stops untouched, no name matching');
  let v = em.routeView(tpl, sel, {});
  assert.deepEqual([v.days[0].stops[0].chosen, v.days[0].stops[0].saved], ['مؤكد سابقًا', true]);
  assert.equal(v.days[0].stops.at(-1).chosen, null, 'same label, different stop: not confirmed automatically');
  sel = em.changedStop(sel, 0, 0, 'other-hotel', true);
  v = em.routeView(tpl, sel, {'0:0': {label: 'fixture-base', placeId: 'other-hotel', name: 'فندق آخر'}});
  assert.deepEqual([v.days[0].stops[0].chosen, v.days[0].stops[0].saved], ['فندق آخر', false]);
  assert.match(em.editError({code: 'ROUTE_SAVED_PLACE_OBSOLETE'}), /لم يعد صالحًا/);
});

test('preview remembers only IDs from an approved review, by stop', () => {
  const p = pe.preview(model, {kind: 'remove', baseRevision: model.revision, activityId: 'a-cistern'});
  const next = pe.apply(model, p.change);
  const tpl = pe.template(next, 'trip-ist');
  assert.ok(tpl.days.every(d => d.stops.every(s => s.savedPlaceId === null)));
  let sel = em.routeSelection(tpl);
  sel = em.changedStop(sel, 1, 0, 'hotel-id', true);
  const saved = pe.remember({}, sel);
  assert.deepEqual(Object.keys(saved), ['d2|$start']);
  const again = pe.template(next, 'trip-ist', saved);
  assertSchema('RouteReviewTemplate', again);
  assert.equal(again.days[1].stops[0].savedPlaceId, 'hotel-id');
  assert.equal(again.days[1].stops.at(-1).savedPlaceId, null, 'same hotel name at day end is a different stop');
});

test('own activity (#35): request never guesses; needs-input, preview and conflict from the real server', () => {
  assert.deepEqual(em.addRequest({revision: 2}, 'd1', {title: ' عرض موسيقي ', place: 'الساحة', duration: 45, at: '18:30'}),
    {kind: 'add', baseRevision: 2, dayId: 'd1', title: 'عرض موسيقي', place: 'الساحة', duration: 45, start: 1110});
  assert.deepEqual(em.addRequest({revision: 2}, 'd1', {title: 'عرض', place: '', duration: null, at: ''}),
    {kind: 'add', baseRevision: 2, dayId: 'd1', title: 'عرض'}, 'unknown place and duration are left out, not invented');
  assert.throws(() => em.addRequest({revision: 2}, 'd1', {title: '  '}), /اسم النشاط/);
  assert.throws(() => em.addRequest({revision: 2}, 'd1', {title: 'x', at: '6pm'}), /اختر الوقت/);
  assertSchema('PrivateEditResult', ex('edit-add'));
  assertSchema('PrivateEditResult', ex('edit-needs-input'));
  assert.equal(em.impactView(ex('edit-add'), {days: []}).lines[0], 'يُضاف «Sunset walk» في اليوم 1 · 09:00');
  assert.match(em.impactView(ex('edit-needs-input'), null).text, /دون المكان والمدة/);
  assert.match(em.editError({code: 'EDIT_DUPLICATE_ACTIVITY'}), /موجود في الرحلة/);
});

test('preview stand-in: own activity goes through the same contract shapes', () => {
  const needs = pe.preview(model, {kind: 'add', baseRevision: model.revision, dayId: 'd2', title: 'عرض'});
  assertSchema('PrivateEditResult', needs.needs);
  const r = pe.preview(model, {kind: 'add', baseRevision: model.revision, dayId: 'd2', title: 'عرض موسيقي', place: 'الساحة', duration: 30, start: 1020});
  assert.deepEqual(r.change.to, {dayId: 'd2', start: 1020, duration: 30});
  const next = pe.apply(model, r.change, r.add);
  assertSchema('TripModel', next);
  assert.equal(next.days[1].items.find(i => i.title === 'عرض موسيقي').provenance, 'user_added');
  assertSchema('RouteReviewTemplate', pe.template(next, 'trip-ist'));
  const clash = pe.preview(model, {kind: 'add', baseRevision: model.revision, dayId: 'd2', title: 'عرض', place: 'الساحة', duration: 60, start: 560});
  assertSchema('PrivateEditResult', clash.conflict);
  assert.throws(() => pe.preview(model, {kind: 'add', baseRevision: model.revision, dayId: 'd2', title: 'آيا صوفيا', place: 'آيا صوفيا', duration: 30}), e => e.code === 'EDIT_DUPLICATE_ACTIVITY');
});

test('obsolete saved place (#127/#145): named, cleared from selection, chosen again', () => {
  const tpl = ex('edit-route-template');
  tpl.days[0].stops[0] = {...tpl.days[0].stops[0], savedPlaceId: 'old-id', savedAt: '2026-11-01T10:00:00Z'};
  const route = {proposalId: 'p', template: tpl, selection: em.routeSelection(tpl), chosen: {}};
  assert.equal(route.selection.days[0].stops[0].placeId, 'old-id');
  const blocked = {status: 'route_review_blocked', canApprove: false, requests: 2, legs: [], issues: [{dayId: 'd1', transitionId: tpl.days[0].legs[0].transitionId, stopId: '$start', code: 'ROUTE_SAVED_PLACE_OBSOLETE'}]};
  assertSchema('RouteReviewBlocked', blocked);
  const view = em.reviewView(blocked, tpl);
  assert.match(view.issues[0], /لم يعد صالحًا.*«fixture-base»/);
  assert.deepEqual(view.obsolete, [{dayId: 'd1', stopId: '$start'}]);
  const next = em.dropObsolete(route, view.obsolete);
  assert.deepEqual([next.selection.days[0].stops[0].placeId, next.selection.days[0].stops[0].confirmed], ['', false]);
  assert.equal(next.template.days[0].stops[0].savedPlaceId, null);
  const v = em.routeView(next.template, next.selection, next.chosen);
  assert.deepEqual([v.days[0].stops[0].chosen, v.days[0].stops[0].saved, v.ready], [null, false, false]);
  assert.equal(em.dropObsolete(route, []), route);
});

test('required overnight place (#175/#178): pre-selected, locked with a note, wins over own saved ID, cleared when obsolete', () => {
  const tpl = ex('edit-route-template');
  tpl.days[0].stops[0] = {...tpl.days[0].stops[0], savedPlaceId: 'own-old', savedAt: '2026-11-01T10:00:00Z', requiredPlaceId: 'neighbor-hotel', requiredSavedAt: '2026-11-02T10:00:00Z'};
  assertSchema('RouteReviewTemplate', tpl);
  const route = {proposalId: 'p', template: tpl, selection: em.routeSelection(tpl), chosen: {}};
  const stop = route.selection.days[0].stops[0];
  assert.deepEqual(stop, {id: '$start', label: stop.label, placeId: 'neighbor-hotel', confirmed: true});// no template metadata is posted
  const st = em.routeView(route.template, route.selection, route.chosen).days[0].stops[0];
  assert.deepEqual([st.chosen, st.locked, st.saved], ['نفس مبيت الليلة السابقة', true, false]);
  assert.match(st.note, /اليوم المجاور الذي لم يتغير/);
  assert.equal(st.reuse, null);
  const next = em.dropObsolete(route, [{dayId: tpl.days[0].dayId, stopId: '$start'}]);
  assert.equal(next.template.days[0].stops[0].requiredPlaceId, undefined);
  const after = em.routeView(next.template, next.selection, next.chosen).days[0].stops[0];
  assert.deepEqual([after.chosen, after.locked], [null, false]);
});

test('preview mock mirrors the required overnight hint only from an unaffected neighbor', () => {
  const model = JSON.parse(read('contracts/examples/current/trip-model.json'));
  const [d1, d2] = model.days;
  const saved = {[`${d1.id}|$end`]: {placeId: 'hotel-1', at: '2026-11-02T10:00:00Z'}};
  const t = pe.template(model, 'trip-ist', saved, [d2.id]);
  assertSchema('RouteReviewTemplate', t);
  const start = t.days[0].stops[0];
  assert.equal(start.requiredPlaceId, 'hotel-1');
  assert.equal(pe.template(model, 'trip-ist', saved, [d1.id, d2.id]).days[1].stops[0].requiredPlaceId, undefined);
});

test('route and review titles use the trip day number when only later days are affected', () => {
  const model = JSON.parse(read('contracts/examples/current/trip-model.json'));
  const t = pe.template(model, 'trip-ist', {}, [model.days[1].id]);
  const v = em.routeView(t, em.routeSelection(t), {}, model);
  assert.match(v.days[0].title, /^اليوم 2 · /);
  assert.match(em.routeView(t, em.routeSelection(t), {}).days[0].title, /^اليوم 1 · /);// legacy callers without a model
});

test('lighter review: an approved trip asks only for the new stop; modes summarised; hint counts what is missing', () => {
  const model = JSON.parse(read('contracts/examples/current/trip-model.json'));
  const saved = pe.seedSaved(model);
  const day = model.days[1];
  const add = pe.preview(model, {kind: 'add', baseRevision: model.revision, dayId: day.id, title: 'عرض', place: 'الساحة', duration: 30});
  const next = pe.apply(model, add.change, add.add);
  const t = pe.template(next, 'trip-ist', saved, [day.id]);
  const v = em.routeView(t, em.routeSelection(t), {}, next);
  const open = v.days[0].stops.filter(s => !s.chosen);
  assert.deepEqual(open.map(s => s.label), ['الساحة']);
  assert.equal(v.missing, 1);
  assert.match(v.hint, /^حدد مكان محطة واحدة فقط/);
  assert.match(v.days[0].modeSummary, /^مشي \(\d+\)$/);
  const removeT = pe.template(model, 'trip-ist', saved, [day.id]);
  const rv = em.routeView(removeT, em.routeSelection(removeT), {}, model);
  assert.equal(rv.missing, 0);
  assert.match(rv.hint, /كل المحطات لها أماكن/);
});

test('day screen has one add entry that opens the composer with place search; no fixed sample candidate', () => {
  const day = read('mobile/ui/screens/DayScreen.js'), shell = read('mobile/ui/AppShell.js');
  assert.ok(!day.includes('أو أضف نشاطًا تعرفه بنفسك'));
  assert.ok(shell.includes('onAdd={addOwn}'));
  assert.ok(!shell.includes('sampleCandidate') && !read('mobile/ui/contract-mock.js').includes('PREVIEW_CANDIDATE'));
});
