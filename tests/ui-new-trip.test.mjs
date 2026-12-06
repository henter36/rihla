import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {assertSchema} from './contract-response-check.mjs';
const require = createRequire(import.meta.url);
const nt = require('../mobile/ui/new-trip-model.cjs');
const pe = require('../mobile/ui/preview-edits.cjs');
const em = require('../mobile/ui/edit-model.cjs');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-06T08:00:00Z');
const ID = '3f2b8c1e-5d4a-4b6c-9e7f-0a1b2c3d4e5f';
const filled = () => ({...nt.initialForm(NOW), destination: 'إسطنبول', basePlace: 'فندق السلطان', interests: ['history', 'food'], consent: true});

test('basics: the zone follows the destination; unknown cities ask for the country', () => {
  assert.equal(nt.zoneFor('إسطنبول، تركيا'), 'Europe/Istanbul');
  assert.equal(nt.zoneFor('Girona'), 'Europe/Madrid');
  assert.equal(nt.zoneFor('مدينة غير معروفة'), null);
  assert.equal(nt.zoneOf({destination: 'مدينة غير معروفة', zone: 'Asia/Tbilisi'}), 'Asia/Tbilisi');
  assert.equal(nt.endDate({startDate: '2026-12-20', days: 3}), '2026-12-22');
});

test('basics: the request matches GenerationInput; pace maps to a daily cap; base place is planning-only', () => {
  const body = nt.buildRequest(filled(), ID, NOW);
  assertSchema('GenerationInput', body);
  assert.equal(body.planning.zone, 'Europe/Istanbul');
  assert.equal(body.planning.basePlace, 'فندق السلطان');
  assert.equal(body.endDate, nt.endDate(filled()));
  assert.deepEqual(body.activityPreferences, {interests: ['history', 'food'], maxDailyActivities: 3});
  assert.equal(body.consent, true);
});

test('basics: consent, zone, base place and future dates are checked before any request', () => {
  assert.match(nt.check({...filled(), consent: false}, NOW), /وافق/);
  assert.match(nt.check({...filled(), destination: 'مدينة غير معروفة'}, NOW), /البلد/);
  assert.match(nt.check({...filled(), basePlace: ''}, NOW), /المبيت/);
  assert.match(nt.check({...filled(), startDate: '2026-12-01'}, NOW), /مستقبلية/);
  assert.equal(nt.check(filled(), NOW), null);
});

test('preview draft is a valid ItineraryDraft over the requested dates, and its route template is valid', () => {
  const sample = JSON.parse(read('contracts/examples/current/trip-model.json'));
  const body = nt.buildRequest({...filled(), days: 5}, ID, NOW);
  const draft = pe.generatedDraft(body, sample, new Date(NOW));
  assertSchema('ItineraryDraft', draft);
  assert.equal(draft.model.days.length, 5);
  assert.deepEqual([draft.model.days[0].date, draft.model.days[4].date], [body.startDate, body.endDate]);
  assert.equal(new Set(draft.model.days.flatMap(d => d.items.map(i => i.id))).size, draft.model.days.flatMap(d => d.items).length);
  assert.ok(draft.model.days.every(d => d.startPlace === 'فندق السلطان'));
  const tpl = pe.template(draft.model, 'trip-ist', {}, null);
  assertSchema('RouteReviewTemplate', tpl);
  const v = em.routeView(tpl, em.routeSelection(tpl), {}, draft.model);
  assert.equal(v.days.length, 5);
  assert.match(v.hint, /اطلب الاقتراحات دفعة واحدة/);
  assert.ok(draft.model.days.every(d => d.items.every(i => i.kind === 'transition' || i.place !== 'الفندق')));
});

test('draft view: summary, honest note, per-day visits; expired drafts cannot be reviewed', () => {
  const sample = JSON.parse(read('contracts/examples/current/trip-model.json'));
  const draft = pe.generatedDraft(nt.buildRequest(filled(), ID, NOW), sample, new Date(NOW));
  const v = nt.draftView(draft, NOW);
  assert.match(v.summary, /^\d+ نشاطًا في 3 من 3 أيام$/);
  assert.match(v.note, /غير معتمدة/);
  assert.equal(v.days.length, 3);
  assert.ok(v.days[1].items.length > 0 && /^\d\d:\d\d$/.test(v.days[1].items[0].time));
  assert.equal(v.canReview, true);
  assert.equal(nt.draftView(draft, Date.parse(draft.expiresAt) + 1).canReview, false);
  assert.match(nt.draftView({...draft, routeReviewAvailable: false}, NOW).blockedNote, /لا يمكن اعتماد/);
});

test('UI wiring: trips screen starts the flow; shell uses /itineraries/* and opens the saved trip', () => {
  const shell = read('mobile/ui/AppShell.js');
  assert.ok(shell.includes("const start=offline?null:()=>setNewTrip({});") && shell.includes("onStart={start}"));
  for (const p of ["'/itineraries/request-id'", "'/itineraries/generate'", '/route-review`', '/approve`,{reviewId,acceptTentativeActivities:true}']) assert.ok(shell.includes(p), p);
  assert.ok(shell.includes('load().then(()=>openProgram(tripId,title))'));
  const vm = require('../mobile/ui/view-models.cjs');
  assert.ok(read('mobile/ui/view-models.cjs').includes("{id:'plan',title:'خطّط رحلة جديدة'"));
  assert.ok(vm);
  assert.ok(read('mobile/ui/screens/NewTripFlow.js').includes('disabled={busy||!accepted}'));
});
