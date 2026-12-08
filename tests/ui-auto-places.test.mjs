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
  const p = await ap.prepare({template, selection: em.routeSelection(template), chosen: {}}, 'إسطنبول', first.search);
  const fewer = structuredClone(template);
  fewer.days[0].stops.splice(1, 1); fewer.days[0].legs = [{transitionId: 'y', from: '$start', to: '$end', departure: 540, deadline: 700, mode: 'walk'}];
  const again = searching();
  const q = await ap.prepare({template: fewer, selection: em.routeSelection(fewer), chosen: {}}, 'إسطنبول', again.search, p.known);
  assert.deepEqual(again.queries, [], 'no search and no question after the edit');
  assert.equal(em.routeView(fewer, q.route.selection, q.route.chosen).ready, true);
});

test('a place the traveler changed wins over the first result next time', async () => {
  const p = await ap.prepare({template, selection: em.routeSelection(template), chosen: {}}, 'إسطنبول', searching().search);
  const changed = {...p.route.chosen, '0:1': {label: 'آيا صوفيا', placeId: 'mine', name: 'اختياري', address: null}};
  const known = ap.remember(p.known, changed);
  const q = await ap.prepare({template, selection: em.routeSelection(template), chosen: {}}, 'إسطنبول', searching().search, known);
  assert.equal(q.route.selection.days[0].stops[1].placeId, 'mine');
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
  assert.match(nt, /title="غيّر مكانًا"/);
  assert.match(nt, /disabled=\{busy\|\|!accepted\} onPress=\{approve\}/, 'saving stays an explicit tap');
  assert.match(ef, /return reviewed\(pid,p\.route\.selection,p\.route\.template\)/);
  assert.match(ef, /st\.chosen&&!st\.locked&&open!==st\.key/, 'any found place can be changed');
});
