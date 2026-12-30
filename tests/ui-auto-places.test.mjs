import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ap from '../mobile/ui/auto-places.cjs';
import em from '../mobile/ui/edit-model.cjs';
import pe from '../mobile/ui/preview-edits.cjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const template = {tripId: 't', baseRevision: 3, fingerprint: 'f', days: [
  {dayId: 'd1', date: '2026-12-20', zone: 'Europe/Istanbul', stops: [{id: '$start', label: 'فندق البوسفور'}, {id: 'a1', label: 'آيا صوفيا'}, {id: '$end', label: 'فندق البوسفور'}], legs: [{transitionId: 'x1', from: '$start', to: 'a1', departure: 540, deadline: 570, mode: 'walk'}, {transitionId: 'x2', from: 'a1', to: '$end', departure: 660, deadline: 700, mode: 'walk'}]},
  {dayId: 'd2', date: '2026-12-21', zone: 'Europe/Istanbul', stops: [{id: '$start', label: 'فندق البوسفور', savedPlaceId: 'saved-hotel'}, {id: 'a2', label: 'بازار'}, {id: '$end', label: 'فندق البوسفور'}], legs: []},
]};
const searching = () => {
  const queries = [];
  return {queries, search: async q => { queries.push(q.query); return pe.places(q); }};
};

test('Rihla prepares every place: one search per label, no tap, ready for review', async () => {
  const s = searching();
  const p = await ap.prepare({template, selection: em.routeSelection(template), chosen: {}}, 'إسطنبول', s.search);
  assert.deepEqual(s.queries, ['فندق البوسفور — إسطنبول', 'آيا صوفيا — إسطنبول', 'بازار — إسطنبول'], 'one search per label, hotel once');
  assert.deepEqual(p.missing, []);
  const v = em.routeView(template, p.route.selection, p.route.chosen);
  assert.equal(v.ready, true, 'the review can run without the traveler choosing anything');
  assert.equal(p.route.selection.days[1].stops[0].placeId, 'saved-hotel', 'a saved place is kept, not replaced by a search');
  const shown = ap.placesView(p.route);
  assert.ok(shown.every(x => x.name && x.address), 'name and address are shown before saving');
  assert.ok(shown.every(x => x.auto));
});

test('an accepted deletion asks nothing again: known places are reused without a new search', async () => {
  const first = searching();
  const p = await ap.prepare({template, selection: em.routeSelection(template), chosen: {}}, 'إسطنبول', first.search, null, 'req-1|إسطنبول');
  const fewer = structuredClone(template);
  fewer.days[0].stops.splice(1, 1); fewer.days[0].legs = [{transitionId: 'y', from: '$start', to: '$end', departure: 540, deadline: 700, mode: 'walk'}];
  const again = searching();
  const q = await ap.prepare({template: fewer, selection: em.routeSelection(fewer), chosen: {}}, 'إسطنبول', again.search, p.known, 'req-1|إسطنبول');
  assert.deepEqual(again.queries, [], 'no search and no question after the edit');
  assert.equal(em.routeView(fewer, q.route.selection, q.route.chosen).ready, true);
});

test('a place the traveler changed for a stop wins for that stop; the label then has two places and is not guessed', async () => {
  const p = await ap.prepare({template, selection: em.routeSelection(template), chosen: {}}, 'إسطنبول', searching().search, null, 'req-1|إسطنبول');
  const sel = em.changedStop(p.route.selection, 0, 0, 'mine', true);
  const changed = {...p.route, selection: sel, chosen: {...p.route.chosen, '0:0': {label: 'فندق البوسفور', placeId: 'mine', name: 'فندقي', address: 'شارع ١'}}};
  const known = ap.remember(p.known, changed);
  const again = searching();
  const q = await ap.prepare({template, selection: em.routeSelection(template), chosen: {}}, 'إسطنبول', again.search, known, 'req-1|إسطنبول');
  assert.equal(q.route.selection.days[0].stops[0].placeId, 'mine', 'the stop keeps the traveler\'s own place');
  assert.notEqual(q.route.selection.days[0].stops[2].placeId, 'mine');
  assert.deepEqual(again.queries, [], 'nothing searched again');
  const extra = structuredClone(template);
  extra.days[1].stops.push({id: 'a9', label: 'فندق البوسفور'});
  const r = await ap.prepare({template: extra, selection: em.routeSelection(extra), chosen: {}}, 'إسطنبول', searching().search, known, 'req-1|إسطنبول');
  assert.deepEqual(r.ambiguous, ['فندق البوسفور'], 'two places for one name: the new stop is left for the traveler');
  assert.equal(r.route.selection.days[1].stops[3].confirmed, false);
  assert.ok(ap.placesView(changed).some(x => x.conflict), 'the review marks the name with two places');
});

test('memory belongs to one draft and destination: same name in another city or a new request is searched again', async () => {
  const p = await ap.prepare({template, selection: em.routeSelection(template), chosen: {}}, 'إسطنبول', searching().search, null, 'req-1|إسطنبول');
  const other = searching();
  const q = await ap.prepare({template, selection: em.routeSelection(template), chosen: {}}, 'أنقرة', other.search, p.known, 'req-1|أنقرة');
  assert.equal(other.queries.length, 3, 'another destination: nothing reused');
  assert.ok(other.queries.every(x => x.endsWith('— أنقرة')));
  const fresh = searching();
  await ap.prepare({template, selection: em.routeSelection(template), chosen: {}}, 'إسطنبول', fresh.search, q.known, 'req-2|إسطنبول');
  assert.equal(fresh.queries.length, 3, 'a new request starts empty');
  assert.equal(ap.emptyKnown().stops.size, 0);
});

test('no result or a failed search is named, the rest stays prepared; no guess is invented', async () => {
  const search = async q => {
    if (q.query.startsWith('بازار')) return {status: 'place_candidates', source: 'Google Maps', retrievedAt: new Date().toISOString(), places: []};
    if (q.query.startsWith('آيا')) throw new Error('down');
    return pe.places(q);
  };
  const p = await ap.prepare({template, selection: em.routeSelection(template), chosen: {}}, 'إسطنبول', search);
  assert.deepEqual(p.missing, ['آيا صوفيا', 'بازار']);
  assert.equal(p.route.selection.days[0].stops[1].confirmed, false);
  assert.equal(p.route.selection.days[0].stops[0].confirmed, true);
  assert.match(ap.TEXT.missing(p.missing), /«آيا صوفيا»، «بازار»/);
  const none = await ap.prepare({template, selection: em.routeSelection(template), chosen: {}}, '', searching().search);
  assert.equal(none.missing.length, 3, 'without a destination nothing is searched');
});

test('both flows prepare places and review without a tap; nothing is saved before the explicit save', () => {
  const nt = read('mobile/ui/screens/NewTripFlow.js'), ef = read('mobile/ui/screens/EditFlow.js');
  assert.match(nt, /ap\.prepare\(/);
  assert.match(nt, /return reviewed\(p\.route\.selection,p\.route\.template\)/);
  assert.match(nt, /known\.current,`\$\{attempt\}\|\$\{locality\}`/, 'memory scoped to the request and destination');
  assert.ok(nt.includes('title="ابدأ من جديد" disabled={busy} onPress={onReset}'));
  const reset = nt.slice(nt.indexOf('<DraftReview '),nt.indexOf('{partial&&<PartialDraft'));
  assert.ok(reset.includes('onReset={()=>{known.current=ap.emptyKnown();setDraft(null);setAttempt(null)'));
  assert.match(nt, /title="غيّر مكانًا"/);
  assert.match(nt, /disabled=\{busy\|\|!accepted\} onPress=\{approve\}/, 'saving stays an explicit tap');
  assert.match(ef, /return reviewed\(pid,p\.route\.selection,p\.route\.template\)/);
  assert.match(ef, /st\.chosen&&!st\.locked&&open!==st\.key/, 'any found place can be changed');
});

test('#401: the server\'s «matched» proposal is used without a search; «uncertain» offers its alternatives as taps', async () => {
  const t = structuredClone(template);
  t.days[0].stops[1].proposedPlace = {placeId: 'aya', name: 'آيا صوفيا', address: 'السلطان أحمد', match: 'matched', source: 'provider_candidate'};
  t.days[1].stops[1].proposedPlace = {placeId: 'baz1', name: 'البازار الكبير', address: 'الفاتح', match: 'uncertain', source: 'provider_candidate'};
  t.days[1].stops[1].alternatives = [{placeId: 'baz2', name: 'بازار التوابل', address: 'أمينونو', match: 'uncertain', source: 'provider_candidate'}, {placeId: 'baz1', name: 'البازار الكبير', address: 'الفاتح', match: 'uncertain', source: 'provider_candidate'}];
  const s = searching();
  const p = await ap.prepare({template: t, selection: em.routeSelection(t), chosen: {}}, 'إسطنبول', s.search, null, 'r|إسطنبول');
  assert.deepEqual(s.queries, ['فندق البوسفور — إسطنبول'], 'no search for a stop the server prepared or left to choose');
  assert.equal(p.route.selection.days[0].stops[1].placeId, 'aya');
  assert.equal(p.route.chosen['0:1'].address, 'السلطان أحمد');
  assert.deepEqual(p.ambiguous, ['بازار'], 'uncertain: not chosen automatically');
  const v = em.routeView(t, p.route.selection, p.route.chosen);
  const st = v.days[1].stops[1];
  assert.deepEqual(st.options.map(o => o.placeId), ['baz1', 'baz2'], 'proposal first, duplicates removed');
  assert.equal(v.days[0].stops[1].options.length, 0, 'a chosen stop offers nothing');
  assert.match(read('mobile/ui/screens/EditFlow.js'), /st\.options\.map\(o=>/);
  assert.match(ap.noteFor(p), /لـ«بازار» أكثر من مكان محتمل؛ اختر المقصود/);
  assert.doesNotMatch(ap.noteFor(p), /لم نجد/, 'an uncertain place is not called «not found»');
});

test('#441: a search result fills only the stops sent to search, never an uncertain stop sharing its name', async () => {
  const t = structuredClone(template);
  t.days[0].stops[1] = {id: 'a1', label: 'بازار', proposedPlace: {placeId: 'baz1', name: 'البازار الكبير', address: 'الفاتح', match: 'uncertain', source: 'provider_candidate'}, alternatives: [{placeId: 'baz2', name: 'بازار التوابل', address: 'أمينونو', match: 'uncertain', source: 'provider_candidate'}]};
  const s = searching();
  const p = await ap.prepare({template: t, selection: em.routeSelection(t), chosen: {}}, 'إسطنبول', s.search, null, 'r|إسطنبول');
  assert.ok(s.queries.includes('بازار — إسطنبول'), 'the day-2 «بازار» is searched');
  assert.ok(p.route.selection.days[1].stops[1].placeId, 'and filled from the search');
  assert.ok(!p.route.selection.days[0].stops[1].placeId, 'the uncertain day-1 «بازار» stays open for the traveler');
  assert.deepEqual(p.ambiguous, ['بازار']);
  assert.deepEqual(em.routeView(t, p.route.selection, p.route.chosen).days[0].stops[1].options.map(o => o.placeId), ['baz1', 'baz2']);
});

const outcomes = () => JSON.parse(read('contracts/examples/current/prepared-place-outcomes.json')).routeReviewTemplate;
test('#441 searchOutcome (owner-approved contract): a stop the server already searched is never searched again by the app', async () => {
  const t = outcomes();
  const s = searching();
  const p = await ap.prepare({template: t, selection: em.routeSelection(t), chosen: {}}, 'مدريد', s.search, null, 'r|مدريد');
  // Eight stops share one name; only the old stop without the field is searched, once.
  assert.deepEqual(s.queries, ['Synthetic Museum — مدريد']);
  const stops = t.days[0].stops, sel = p.route.selection.days[0].stops;
  const filled = stops.map((st, i) => [st.searchOutcome ?? 'legacy', !!sel[i].placeId]);
  for (const [outcome, has] of filled) {
    if (['no_matches', 'provider_failed', 'not_requested', 'deadline_deferred', 'found', 'incomplete'].includes(outcome)) assert.equal(has, false, `${outcome}: not filled from another stop's search`);
  }
  assert.ok(sel[0].placeId, 'saved: the approved place stays');
  assert.ok(sel[stops.findIndex(st => st.id === 'legacy')].placeId, 'legacy: the earlier behavior (searched and filled)');
});

test('#441 each outcome: what the app does and what the traveler reads', async () => {
  const label = n => `محطة ${n}`;
  const stop = (id, outcome, extra = {}) => ({id, label: label(id), placeId: '', confirmed: false, ...(outcome ? {searchOutcome: outcome} : {}), ...extra});
  const cand = (placeId, match) => ({placeId, name: 'مكان ' + placeId, address: 'عنوان', match, source: 'provider_candidate'});
  const t = {tripId: 't', baseRevision: 1, fingerprint: 'f', canApprove: false, days: [{dayId: 'd1', date: '2027-01-02', zone: 'Europe/Madrid', legs: [], stops: [
    stop('found-ok', 'found', {proposedPlace: cand('p1', 'matched')}),
    stop('found-maybe', 'found', {proposedPlace: cand('p2', 'uncertain')}),
    stop('partial', 'incomplete', {proposedPlace: cand('p3', 'matched')}),
    stop('partial-alts', 'incomplete', {alternatives: [cand('p4', 'uncertain')]}),
    stop('none', 'no_matches'), stop('down', 'provider_failed'), stop('late', 'deadline_deferred'), stop('vague', 'not_requested'),
    stop('old'),
  ]}]};
  const s = searching();
  const p = await ap.prepare({template: t, selection: em.routeSelection(t), chosen: {}}, 'مدريد', s.search, null, 'r|مدريد');
  assert.deepEqual(s.queries, [`${label('old')} — مدريد`], 'only the stop from an older server is searched');
  const sel = p.route.selection.days[0].stops;
  assert.equal(sel[0].placeId, 'p1', 'found + matched: used without a tap');
  assert.deepEqual(p.ambiguous, [label('found-maybe'), label('partial'), label('partial-alts')], 'uncertain or incomplete: the traveler chooses from what the server found');
  assert.deepEqual(p.held.map(h => h.outcome), ['no_matches', 'provider_failed', 'deadline_deferred', 'not_requested']);
  for (const h of p.held) assert.ok(p.missing.includes(h.label), `${h.outcome}: left open for the traveler`);
  const note = ap.noteFor(p);
  assert.match(note, /لم يُرجع البحث نتيجة لـ«محطة none»، وهذا لا يعني أنه غير موجود/);
  assert.match(note, /تعذر البحث عن «محطة down» لدى مزوّد الخرائط الآن/);
  assert.match(note, /لم نكمل البحث عن «محطة late» في الوقت المتاح/);
  assert.match(note, /لم نجد صيغة بحث مناسبة لـ«محطة vague»/);
  assert.doesNotMatch(note, /لم نجد مكان «محطة (none|down|late|vague)»/, 'a held stop is never called «not found»');
  // A place the traveler already chose in this draft still applies to a held stop of that name.
  const known = ap.remember(p.known, {...p.route, chosen: {...p.route.chosen, '0:4': {label: label('none'), placeId: 'mine', name: 'اختياري', address: null}}, selection: em.changedStop(p.route.selection, 0, 4, 'mine', true)});
  const again = await ap.prepare({template: t, selection: em.routeSelection(t), chosen: {}}, 'مدريد', searching().search, known, 'r|مدريد');
  assert.equal(again.route.selection.days[0].stops[4].placeId, 'mine');
  assert.ok(!again.held.some(h => h.label === label('none')));
});

test('#449 review: a held stop takes only the traveler\'s explicit choice for that very stop, never a same-name place', async () => {
  const st = (id, outcome) => ({id, label: 'بازار', placeId: '', confirmed: false, ...(outcome ? {searchOutcome: outcome} : {})});
  const t = {tripId: 't', baseRevision: 1, fingerprint: 'f', canApprove: false, days: [
    {dayId: 'd1', date: '2027-01-02', zone: 'Europe/Madrid', legs: [], stops: [st('A')]},
    {dayId: 'd2', date: '2027-01-03', zone: 'Europe/Madrid', legs: [], stops: [st('B', 'provider_failed')]},
  ]};
  // Round 1: A (older server, no field) is searched and filled automatically; B waits.
  const one = await ap.prepare({template: t, selection: em.routeSelection(t), chosen: {}}, 'إسطنبول', searching().search, null, 'r|إسطنبول');
  assert.ok(one.route.selection.days[0].stops[0].placeId, 'A: filled');
  assert.ok(!one.route.selection.days[1].stops[0].placeId, 'B: open');
  // Round 2 (e.g. after an edit): A's automatic result is in memory under the same name; B stays open.
  const s2 = searching();
  const two = await ap.prepare({template: t, selection: em.routeSelection(t), chosen: {}}, 'إسطنبول', s2.search, one.known, 'r|إسطنبول');
  assert.ok(two.route.selection.days[0].stops[0].placeId, 'A: from memory');
  assert.ok(!two.route.selection.days[1].stops[0].placeId, 'B: not filled from A by name');
  assert.deepEqual(two.held, [{label: 'بازار', outcome: 'provider_failed'}]);
  assert.deepEqual(s2.queries, [], 'nothing searched again');
  // The traveler explicitly chooses B's place: it stays for B.
  const chosen = {...two.route, selection: em.changedStop(two.route.selection, 1, 0, 'baz-b', true), chosen: {...two.route.chosen, '1:0': {label: 'بازار', placeId: 'baz-b', name: 'بازار ب', address: null}}};
  const three = await ap.prepare({template: t, selection: em.routeSelection(t), chosen: {}}, 'إسطنبول', searching().search, ap.remember(two.known, chosen), 'r|إسطنبول');
  assert.equal(three.route.selection.days[1].stops[0].placeId, 'baz-b');
  assert.deepEqual(three.held, []);
});

test('#449 review: one name with two different reasons keeps both', async () => {
  const st = (id, outcome) => ({id, label: 'سوق', placeId: '', confirmed: false, searchOutcome: outcome});
  const t = {tripId: 't', baseRevision: 1, fingerprint: 'f', canApprove: false, days: [{dayId: 'd1', date: '2027-01-02', zone: 'Europe/Madrid', legs: [], stops: [st('a', 'no_matches'), st('b', 'provider_failed'), st('c', 'no_matches')]}]};
  const p = await ap.prepare({template: t, selection: em.routeSelection(t), chosen: {}}, 'مدريد', searching().search, null, 'r|مدريد');
  assert.deepEqual(p.held.map(h => h.outcome), ['no_matches', 'provider_failed']);
  assert.deepEqual(p.missing, ['سوق'], 'the name is listed once');
  const note = ap.noteFor(p);
  assert.match(note, /لم يُرجع البحث نتيجة لـ«سوق»/);
  assert.match(note, /تعذر البحث عن «سوق»/);
});
