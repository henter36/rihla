import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import wm from '../mobile/ui/wishlist-model.cjs';

const byText = (a, b) => a.localeCompare(b);
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const wishlist = JSON.parse(read('contracts/examples/proposed/wishlist.json'));

test('wishlist view: Arabic detail, source label, empty state', () => {
  const v = wm.wishlistView(wishlist);
  assert.equal(v.available, true);
  assert.equal(v.count, 2);
  assert.equal(v.items[0].title, 'متحف الألعاب');
  assert.equal(v.items[0].source, 'من «أين نضعه؟»');
  assert.match(v.items[1].detail, /إن سمح الطقس/);
  const empty = wm.wishlistView({tripId: 't', revision: 0, items: []});
  assert.equal(empty.count, 0);
  assert.match(empty.empty, /قائمة الرغبات/);
  assert.equal(wm.wishlistView(null).available, false);
});

test('wishlist item becomes a placement candidate with a default duration', () => {
  const c = wm.toCandidate({id: 'w', title: 'جولة', place: 'المرسى', duration: null, candidateId: null});
  assert.deepEqual(c, {candidateId: null, title: 'جولة', place: 'المرسى', duration: 60, openingWindows: []});
  assert.equal(wm.toCandidate(wishlist.items[0]).title, 'متحف الألعاب');
});

test('candidate becomes a WishlistAdd.item with exactly the contract fields', () => {
  const item = wm.toWishlistItem({title: 'متحف', place: 'متحف', duration: 90, openingWindows: []});
  assert.deepEqual(Object.keys(item).sort(byText), ['candidateId', 'duration', 'note', 'place', 'source', 'title']);
  assert.equal(item.source, 'placement');
  assert.equal(wm.toWishlistItem({title: 'x', place: 'y', duration: 1.5}, 'manual').duration, null);
  const line = read('contracts/openapi.yaml').split('\n').find(l => l.startsWith('    WishlistAdd: '));
  const allowed = Object.keys(JSON.parse(line.slice('    WishlistAdd: '.length)).properties.item.properties).sort(byText);
  assert.deepEqual(Object.keys(item).sort(byText), allowed);
});

test('duplicates are detected by title and place', () => {
  assert.equal(wm.contains(wishlist, {title: 'متحف الألعاب ', place: wishlist.items[0].place}), true);
  assert.equal(wm.contains(wishlist, {title: 'مكان آخر', place: 'هناك'}), false);
  assert.equal(wm.contains(null, {title: 'a', place: 'b'}), false);
});

test('errors are Arabic and distinguish conflict, missing endpoint and offline', () => {
  assert.match(wm.wishlistError({status: 409}), /حدّثناها/);
  assert.match(wm.wishlistError({status: 405}), /غير متاحة/);
  assert.match(wm.wishlistError({offline: true}), /لا اتصال/);
  assert.equal(wm.wishlistError(new Error('x')), 'تعذر تحديث قائمة الرغبات.');
});

test('a full list (100, #164) says so and hides the add button', () => {
  const full = {revision: 3, items: Array.from({length: wm.WISHLIST_LIMIT}, (_, i) => ({id: 'w' + i, title: 't' + i, place: 'p'}))};
  assert.match(wm.wishlistError({status: 409}, full), /القائمة ممتلئة \(100 مكان\)/);
  assert.match(wm.wishlistError({status: 409}, {items: []}), /حدّثناها/);
  assert.equal(wm.canAdd(full, {title: 'جديد', place: 'هنا'}), false);
  assert.equal(wm.canAdd({items: []}, {title: 'جديد', place: 'هنا'}), true);
  assert.equal(wm.canAdd(null, {title: 'جديد', place: 'هنا'}), false);
});

test('UI wiring: day screen section, sheet fallback, shell uses revision and blocks offline', () => {
  const day = read('mobile/ui/screens/DayScreen.js');
  assert.match(day, /قائمة الرغبات/);
  assert.match(day, /جد له وقتًا/);
  const sheet = read('mobile/ui/screens/AddActivitySheet.js');
  assert.match(sheet, /أضفه لقائمة الرغبات/);
  const shell = read('mobile/ui/AppShell.js');
  assert.match(shell, /\/wishlist`\)\.catch\(\(\)=>null\)/, 'wishlist is optional while proposed');
  assert.match(shell, /baseRevision=\$\{program\.wishlist\?\.revision/);
  assert.ok(shell.includes('const updateWishlist=request=>{\n  if(offline){setNote(om.BLOCKED)'), 'offline blocks wishlist edits');
  const mock = read('mobile/ui/contract-mock.js');
  assert.match(mock, /async delete\(path\)/);
});
