import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import lm from '../mobile/ui/late-model.cjs';
import pe from '../mobile/ui/preview-edits.cjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const template = {tripId: 't', baseRevision: 2, dayId: 'd1', date: '2026-12-20', zone: 'Europe/Istanbul', completedIds: [], endPlace: 'فندق السلطان', limits: {}, note: '',
  activities: [{id: 'a1', title: 'آيا صوفيا', place: 'آيا صوفيا', start: 540, duration: 90, completed: false, protected: false},
    {id: 'a2', title: 'البازار', place: 'البازار الكبير', start: 660, duration: 60, completed: false, protected: true}]};
const blank = {completedCount: 0, skipIds: [], order: null, ready: '10:00', currentId: '', currentFix: null, capturedAt: null, stops: {}};
const searching = () => { const q = []; return {q, search: async x => { q.push(x.query); return pe.places(x); }}; };

test('«تأخرت» arrives prepared: every stop has a place; with nothing finished the traveler is assumed at the day\'s lodging', async () => {
  const s = searching();
  const p = await lm.prepareLate(template, blank, 'إسطنبول', s.search);
  assert.deepEqual(Object.keys(p.stops).sort((a, b) => a.localeCompare(b)), ['$return', 'a1', 'a2']);
  assert.ok(Object.values(p.stops).every(x => x.confirmed && x.placeId));
  assert.equal(p.current.label, 'فندق السلطان', 'owner decision: assumed at the lodging unless something says otherwise');
  assert.equal(s.q.filter(x => x.startsWith('فندق السلطان')).length, 1, 'one search for a label used twice');
  const rows = lm.stopsView(template, {...blank, stops: p.stops}, p.chosen);
  assert.ok(rows.every(r => r.chosen), 'no «حدد المكان» left');
  const moving = await lm.prepareLate(template, blank, 'إسطنبول', searching().search, new Map(), {startPlace: 'فندق الأمس'});
  assert.equal(moving.current.label, 'فندق الأمس', 'a hotel change today: the day starts at last night\'s hotel');
  const stated = await lm.prepareLate({...template, startPlace: 'فندق البداية'}, blank, 'إسطنبول', searching().search, new Map(), {startPlace: 'غيره'});
  assert.equal(stated.current.label, 'فندق البداية');
});

test('after a finished visit the assumed place is that visit; a set current place or device reading is kept', async () => {
  const p = await lm.prepareLate(template, {...blank, completedCount: 1}, 'إسطنبول', searching().search);
  assert.equal(p.current.label, 'آيا صوفيا');
  assert.equal(p.stops.a1, undefined, 'a finished visit is not a remaining stop');
  const kept = await lm.prepareLate(template, {...blank, currentId: 'mine', capturedAt: new Date().toISOString()}, 'إسطنبول', searching().search);
  assert.equal(kept.current, null);
  const fix = await lm.prepareLate(template, {...blank, currentFix: {point: {latitude: 41, longitude: 29}}}, 'إسطنبول', searching().search);
  assert.equal(fix.current, null);
});

test('places already chosen are not searched again; a label without result stays open', async () => {
  const first = await lm.prepareLate(template, blank, 'إسطنبول', searching().search);
  const again = searching();
  await lm.prepareLate(template, blank, 'إسطنبول', again.search, first.known);
  assert.deepEqual(again.q, []);
  const none = await lm.prepareLate(template, blank, 'إسطنبول', async x => x.query.startsWith('البازار') ? {status: 'place_candidates', source: 'Google Maps', retrievedAt: new Date().toISOString(), places: []} : pe.places(x));
  assert.equal(none.stops.a2, undefined);
  assert.ok(none.stops.a1);
});

test('an invalidated device reading is dropped with its result; a chosen place stays', () => {
  const withFix = {...blank, currentFix: {point: {latitude: 41, longitude: 29}, capturedAt: 'x'}, capturedAt: 'x'};
  assert.deepEqual(lm.dropFix(withFix), {...blank, currentFix: null, capturedAt: null});
  const chosen = {...blank, currentId: 'p1', capturedAt: 'y'};
  assert.equal(lm.dropFix(chosen), chosen);
  assert.match(lm.CURRENT_NOTE, /دقيقتين/);
});

test('finished visits are assumed from the schedule; the traveler corrects them', () => {
  const at = h => Date.parse(`2026-12-20T${String(h - 3).padStart(2, '0')}:00:00Z`);
  const r = lm.scheduleHistory(template, blank, at(11));
  assert.equal(r.form.completedCount, 1, 'آيا صوفيا ended at 10:30');
  assert.equal(r.assumed, 'آيا صوفيا');
  assert.match(lm.ASSUMED_DONE(r.assumed), /حسب الجدول/);
  assert.equal(lm.scheduleHistory(template, blank, at(10)).assumed, null, 'nothing has ended yet: nothing assumed');
  assert.equal(lm.scheduleHistory(template, blank, at(13)).form.completedCount, 2, 'every visit whose time passed, in order');
  assert.equal(lm.scheduleHistory(template, {...blank, completedCount: 2}, at(13)).assumed, null, 'already recorded');
  const src = read('mobile/ui/screens/RunningLate.js');
  assert.match(src, /lm\.scheduleHistory\(template,lm\.active\.initializeActive\(template,day,now\(\)\),now\(\)\)/);
  assert.match(src, /setDoneAssumed\(null\)/, 'a correction clears the assumption note');
});

test('the screen prepares on open, offers the device location in one tap, and still sends nothing before «احسب»', () => {
  const src = read('mobile/ui/screens/RunningLate.js');
  assert.match(src, /lm\.prepareLate\(template,form,locality,api\.search,known\.current,day\)/);
  assert.match(src, /<LocationCapture purpose="active" fixture=\{fixture\}/, 'fixture readings in the synthetic environment');
  assert.match(src, /onInvalidate=\{dropFix\}/);
  assert.match(src, /setForm\(lm\.dropFix\);setResult\(null\)/, 'a result built on a dropped reading is cleared');
  assert.match(src, /const assume=p\.current&&!own\.current;/, 'a late preparation never overrides the traveler\'s own choice');
  assert.match(src, /const pickCurrent=\(p,name\)=>\{own\.current=true;/);
  assert.match(src, /const useFix=fix=>\{own\.current=true;/);
  assert.match(src, /const fixture=useFixture\(\);/);
  assert.match(read('mobile/App.js'), /<FixtureContext\.Provider value=\{fixture\}>(?:<MonitoringScope [^>]*\/>)?<AppShell /);
  assert.match(read('mobile/ui/screens/ReturnPlanFlow.js'), /<LocationCapture purpose="active" fixture=\{fixture\}/);
  assert.match(src, /افترضنا أنكم هنا/);
  assert.doesNotMatch(src, /لا نقرأ موقع الجهاز/);
  assert.match(src, /onPress=\{\(\)=>send\(form\)\}/);
});

test('#401: approved places in the «تأخرت» template are used without a search', async () => {
  const t = {...template, startPlace: 'فندق السلطان', startSavedPlaceId: 'hotel-id', endSavedPlaceId: 'hotel-id',
    activities: template.activities.map(a => a.id === 'a1' ? {...a, savedPlaceId: 'aya-id'} : a)};
  const s = searching();
  const p = await lm.prepareLate(t, blank, 'إسطنبول', s.search);
  assert.deepEqual(s.q, ['البازار الكبير — إسطنبول'], 'only the stop without an approved place is searched');
  assert.equal(p.stops.a1.placeId, 'aya-id');
  assert.equal(p.stops.$return.placeId, 'hotel-id');
  assert.deepEqual(p.current, {placeId: 'hotel-id', name: 'فندق السلطان', label: 'فندق السلطان'});
  const after = await lm.prepareLate(t, {...blank, completedCount: 1}, 'إسطنبول', searching().search);
  assert.equal(after.current.placeId, 'aya-id', 'after a finished visit: its approved place');
});
