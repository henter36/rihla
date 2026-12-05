import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import al from '../mobile/ui/album-model.cjs';
import {assertSchema} from './contract-response-check.mjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const album = JSON.parse(read('contracts/examples/proposed/activity-album.json'));
const clone = x => JSON.parse(JSON.stringify(x));

test('the preview album matches the contract', () => {
  assertSchema('ActivityAlbum', album);
  assertSchema('ActivityAlbum', {activityId: 'x', eventImages: [], placeImages: [], checkedAt: '2026-12-04T08:00:00Z'});
  const many = Array.from({length: 8}, (_, i) => ({...album.eventImages[0], id: 'm' + i, contentHash: 'mh' + i}));
  assert.equal(al.albumView({...album, eventImages: many}).event.length, 6, 'at most 6 shown');
});

test('sizes of one photo count once, keeping the largest; place photos stay apart', () => {
  const v = al.albumView(album);
  assert.deepEqual(v.event.map(i => i.id), ['e1', 'e2', 'e3'], 'e1-small is the same photo');
  assert.equal(v.title, 'صور الفعالية (3)');
  assert.equal(v.countNote, null);
  assert.equal(v.cover.id, 'e1');
  assert.deepEqual(v.place.map(i => i.id), ['p1']);
  assert.match(v.placeNote, /لا تمثّل هذه الفعالية/);
});

test('previous editions are labelled; display and download rights are separate; credit shown', () => {
  const [first, , old] = al.albumView(album).event;
  assert.deepEqual([first.edition, first.downloadable], [null, true]);
  assert.deepEqual([old.edition, old.downloadable], ['من نسخة 2025', false]);
  assert.match(old.credit, /^من الشريك · © شريك الجولات/);
  assert.ok(first.alt.length > 0);
});

test('fewer photos are shown as they are; none is not an error', () => {
  const two = clone(album); two.eventImages = two.eventImages.slice(0, 3);
  assert.equal(al.albumView(two).countNote, 'صورتان متاحتان فقط.');
  const none = al.albumView({...album, eventImages: []});
  assert.deepEqual([none.cover, none.event.length, none.title, none.countNote], [null, 0, 'صور الفعالية', 'لا صور مرخّصة لهذه الفعالية بعد.']);
  assert.equal(al.albumView(null), null);
});

test('UI wiring: album is optional and never blocks the activity card', () => {
  const shell = read('mobile/ui/AppShell.js');
  assert.ok(shell.includes('/album`).catch(()=>null)'));
  const screen = read('mobile/ui/screens/ActivityScreen.js');
  assert.match(screen, /accessibilityLabel=\{cover\?cover\.alt:'لا صورة مرخّصة بعد'\}/);
  assert.match(screen, /للعرض عند الاتصال فقط/);
});
