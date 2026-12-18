// #605: wish-from-search contract (proposed). Every synthetic example validates against its schema,
// and the shapes refuse provider names/addresses wherever the owner decided only the place ID is kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateAgainst} from './helpers/contract-schema.mjs';

const ex = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/wish-place-source.json', import.meta.url), 'utf8'));
const ok = (name, value) => assert.deepEqual(validateAgainst(name, value), [], name);
const bad = (name, value) => assert.notDeepEqual(validateAgainst(name, value), [], name + ' should reject');

test('search request and replies validate; the request carries no location and no client place identity', () => {
  ok('WishPlaceSearchProposed', ex.search.request);
  ok('WishPlaceSearchResultsProposed', ex.search.response);
  ok('WishPlaceSearchResultsProposed', ex.searchNoResults.response);
  bad('WishPlaceSearchProposed', {...ex.search.request, location: {lat: 1, lng: 2}});
  bad('WishPlaceSearchProposed', {...ex.search.request, query: ''});
  bad('WishPlaceSearchProposed', {...ex.search.request, query: 'x'.repeat(121)});
  bad('WishPlaceSearchResultProposed', {...ex.search.response.results[0], placeId: 'SYNTH_place_001'});
  bad('WishPlaceSearchResultsProposed', {...ex.search.response, results: new Array(11).fill(ex.search.response.results[0])});
});

test('selection takes a server reference only; the receipt validates for new and matched wishes', () => {
  ok('WishPlaceSelectProposed', ex.selectNew.request);
  ok('WishPlaceSelectProposed', ex.matchLegacy.request);
  ok('WishPlaceSelectReceiptProposed', ex.selectNew.response);
  ok('WishPlaceSelectReceiptProposed', ex.matchLegacy.response);
  for (const extra of [{placeId: 'SYNTH_place_001'}, {name: 'متحف'}, {title: 'متحف', place: 'إسطنبول'}]) {
    bad('WishPlaceSelectProposed', {...ex.selectNew.request, ...extra});
  }
  bad('WishPlaceSelectProposed', {baseRevision: 4});
  assert.equal(ex.matchLegacy.response.itemId, ex.matchLegacy.request.itemId);
  assert.ok(ex.selectNew.response.revision > ex.selectNew.request.baseRevision);
});

test('the places read validates; a place wish stores no provider text and a text wish needs a place', () => {
  ok('WishlistWithPlacesProposed', ex.readWithPlaces.response);
  const [live, unavailable, legacy] = ex.readWithPlaces.response.items;
  bad('WishlistPlaceItemProposed', {...live, title: 'متحف تجريبي للفنون'});
  bad('WishlistPlaceItemProposed', {...live, placeRef: null});
  bad('WishlistPlaceItemProposed', {...unavailable, detailsStatus: 'not_applicable'});
  bad('WishlistTextItemProposed', {...legacy, needsPlace: false});
  bad('WishlistTextItemProposed', {...legacy, placeRef: live.placeRef});
  bad('WishPlaceRefProposed', {provider: 'google_places', placeId: 'has space'});
  // Without ?places=1 the old shape still validates, with a neutral label instead of provider text.
  ok('WishlistItem', ex.readWithPlaces.legacyReadOfPlaceItem);
  assert.equal(ex.readWithPlaces.legacyReadOfPlaceItem.title, 'مكان محفوظ');
  bad('Wishlist', ex.readWithPlaces.response);
});

test('export items carry the place ID and nothing from the provider; errors validate', () => {
  for (const item of ex.exportItems) ok('WishlistExportItemProposed', item);
  bad('WishlistExportItemProposed', {...ex.exportItems[0], details: ex.readWithPlaces.response.items[0].details});
  bad('WishlistExportItemProposed', {...ex.exportItems[0], visitWindowEvidence: null});
  for (const e of ex.errors) ok('WishPlaceErrorProposed', e.body);
  bad('WishPlaceErrorProposed', {code: 'WISHLIST_DUPLICATE', existingItemId: ''});
  bad('WishPlaceErrorProposed', {code: 'PROVIDER_DOWN'});
});
