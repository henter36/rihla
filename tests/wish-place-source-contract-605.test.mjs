// #605: wish-from-search contract (proposed). Every synthetic example validates against its schema,
// and the shapes refuse provider names/addresses wherever the owner decided only the place ID is kept.
// The negative cases include those GPT found accepted on 60937aa (review on #704).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateAgainst} from './helpers/contract-schema.mjs';

const ex = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/wish-place-source.json', import.meta.url), 'utf8'));
const ok = (name, value) => assert.deepEqual(validateAgainst(name, value), [], name);
const bad = (name, value) => assert.notDeepEqual(validateAgainst(name, value), [], name + ' should reject');

test('search request and replies validate; no location, no blank query, no client place identity', () => {
  ok('WishPlaceSearchProposed', ex.search.request);
  ok('WishPlaceSearchResultsProposed', ex.search.response);
  ok('WishPlaceSearchResultsProposed', ex.searchNoResults.response);
  bad('WishPlaceSearchProposed', {...ex.search.request, location: {lat: 1, lng: 2}});
  for (const query of ['', '   ', 'x'.repeat(121)]) bad('WishPlaceSearchProposed', {...ex.search.request, query});
  bad('WishPlaceSearchResultProposed', {...ex.search.response.results[0], placeId: 'SYNTH_place_001'});
  bad('WishPlaceSearchResultProposed', {...ex.search.response.results[0], existingItemId: ''});
  bad('WishPlaceSearchResultsProposed', {...ex.search.response, results: new Array(11).fill(ex.search.response.results[0])});
});

test('attribution: Google Maps always present and fixed; third parties named with a safe link or none', () => {
  assert.deepEqual(ex.search.response.attributions.map(a => a.kind), ['google', 'third_party']);
  const details = ex.readWithPlaces.response.items[0].details;
  const third = {kind: 'third_party', name: 'x', url: null};
  for (const attributions of [[], [third], [{kind: 'google', name: 'wrong', url: null}]]) {
    bad('WishPlaceSearchResultsProposed', {...ex.search.response, attributions});
    bad('WishPlaceDetailsProposed', {...details, attributions});
  }
  ok('WishPlaceAttributionProposed', {kind: 'google', name: 'Google Maps', url: null});
  ok('WishPlaceAttributionProposed', third);
  ok('WishPlaceAttributionProposed', {...third, url: 'https://example.test/a'});
  for (const url of ['data:text/html,x', 'ftp://example.test/a', 'http://example.test/a', 'https://exa mple.test']) {
    bad('WishPlaceAttributionProposed', {...third, url});
  }
  bad('WishPlaceAttributionProposed', {...third, name: '   '});
  bad('WishPlaceAttributionProposed', {kind: 'partner', name: 'x', url: null});
  bad('WishPlaceDetailsProposed', {...details, location: {lat: 1, lng: 2}});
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

test('the places read: live carries details, unavailable carries none, text needs a place; one revision with evidence', () => {
  ok('WishlistWithPlacesProposed', ex.readWithPlaces.response);
  const items = ex.readWithPlaces.response.items;
  const [live, unavailable] = items;
  const legacy = items.find(item => item.kind === 'text');
  ok('WishlistTextItemProposed', legacy);
  assert.notEqual(live.visitWindowEvidence, null);
  bad('WishlistPlaceItemProposed', {...live, details: null});
  bad('WishlistPlaceItemProposed', {...unavailable, details: live.details});
  bad('WishlistPlaceItemProposed', {...unavailable, detailsStatus: 'not_applicable'});
  bad('WishlistPlaceItemProposed', {...live, title: 'متحف تجريبي للفنون'});
  bad('WishlistPlaceItemProposed', {...live, placeRef: null});
  const noEvidence = {...live};
  delete noEvidence.visitWindowEvidence;
  bad('WishlistPlaceItemProposed', noEvidence);
  bad('WishlistTextItemProposed', {...legacy, needsPlace: false});
  bad('WishlistTextItemProposed', {...legacy, placeRef: live.placeRef});
  bad('WishPlaceRefProposed', {provider: 'google_places', placeId: 'has space'});
  // Without ?places=1 the old shape still validates, with a neutral label instead of provider text.
  ok('WishlistItem', ex.readWithPlaces.legacyReadOfPlaceItem);
  assert.equal(ex.readWithPlaces.legacyReadOfPlaceItem.title, 'مكان محفوظ');
  bad('Wishlist', ex.readWithPlaces.response);
});

test('saved label: name and address kept with their source and a review mark before public release', () => {
  const items = ex.readWithPlaces.response.items;
  const labelled = items.filter(item => item.kind === 'place' && item.savedLabel);
  assert.deepEqual(labelled.map(item => item.savedLabel.source).sort((a, b) => a.localeCompare(b)), ['google_places', 'model_research']);
  const idOnly = items.find(item => item.kind === 'place' && item.savedLabel === null);
  ok('WishlistPlaceItemProposed', idOnly);
  const label = labelled[0].savedLabel;
  ok('WishPlaceSavedLabelProposed', label);
  bad('WishPlaceSavedLabelProposed', {...label, reviewBeforePublic: false});
  bad('WishPlaceSavedLabelProposed', {...label, source: 'traveler'});
  bad('WishPlaceSavedLabelProposed', {...label, name: '   '});
  bad('WishPlaceSavedLabelProposed', {...label, location: {lat: 1, lng: 2}});
  const noLabel = {...labelled[0]};
  delete noLabel.savedLabel;
  bad('WishlistPlaceItemProposed', noLabel);
  // The old read shows the saved name, and the neutral label only where nothing was saved.
  ok('WishlistItem', ex.readWithPlaces.legacyReadOfLabeledItem);
  assert.equal(ex.readWithPlaces.legacyReadOfLabeledItem.title, items.find(item => item.id === 'w-4').savedLabel.name);
});

test('saved photos: kept with source and photographer credit, served from our server, marked for review', () => {
  const live = ex.readWithPlaces.response.items[0];
  const [photo] = live.savedPhotos;
  ok('WishPlaceSavedPhotoProposed', photo);
  bad('WishPlaceSavedPhotoProposed', {...photo, authors: []});
  bad('WishPlaceSavedPhotoProposed', {...photo, reviewBeforePublic: false});
  bad('WishPlaceSavedPhotoProposed', {...photo, source: 'stock'});
  bad('WishPlaceSavedPhotoProposed', {...photo, url: 'http://example.test/p.jpg'});
  bad('WishPlaceSavedPhotoProposed', {...photo, contentHash: 'abc'});
  bad('WishPlaceSavedPhotoProposed', {...photo, authors: [{name: 'x', url: 'data:text/html,x'}]});
  bad('WishlistPlaceItemProposed', {...live, savedPhotos: new Array(7).fill(photo)});
  const noPhotos = {...live};
  delete noPhotos.savedPhotos;
  bad('WishlistPlaceItemProposed', noPhotos);
  ok('WishlistPlaceItemProposed', {...live, savedPhotos: []});
});

test('export: the full envelope moves wishes to wishlistItems; none inside trips; place has ID, text has text', () => {
  ok('PrivacyExportWithWishlistsProposed', ex.export);
  const [place, text] = ex.export.wishlistItems;
  for (const item of ex.export.wishlistItems) ok('WishlistExportItemProposed', item);
  const trip = ex.export.trips[0];
  for (const key of ['wishlist', 'wishlists', 'wishlistItems']) {
    bad('PrivacyExportWithWishlistsProposed', {...ex.export, trips: [{...trip, [key]: {tripId: trip.id, revision: 1, items: []}}]});
  }
  const {wishlistItems, ...current} = ex.export;
  ok('PrivacyExport', current);
  bad('PrivacyExportWithWishlistsProposed', current);
  ok('PrivacyExportWithWishlistsProposed', {...ex.export, wishlistItems: new Array(150).fill(place)});
  bad('WishlistExportItemProposed', {...place, title: 'متحف تجريبي للفنون', place: 'شارع تجريبي 12، إسطنبول'});
  bad('WishlistExportItemProposed', {...place, placeRef: null});
  bad('WishlistExportItemProposed', {...text, placeRef: place.placeRef});
  bad('WishlistExportItemProposed', {...text, title: null});
  bad('WishlistExportItemProposed', {...text, savedLabel: place.savedLabel});
  const [ref] = place.savedPhotos;
  for (const key of ['url', 'thumbUrl']) bad('WishlistExportItemProposed', {...place, savedPhotos: [{...ref, [key]: 'https://example.test/p.jpg'}]});
  bad('WishlistExportItemProposed', {...text, savedPhotos: [ref]});
  assert.equal(place.savedLabel.source, 'google_places');
  bad('WishlistExportItemProposed', {...place, details: ex.readWithPlaces.response.items[0].details});
  for (const extra of [{visitWindowEvidence: null}, {receipt: {}}, {resultId: 'res-7c1e'}]) {
    bad('WishlistExportItemProposed', {...place, ...extra});
  }
});

test('errors: only an owned duplicate names the existing wish', () => {
  for (const e of ex.errors) ok('WishPlaceErrorProposed', e.body);
  bad('WishPlaceErrorProposed', {code: 'WISHLIST_DUPLICATE'});
  bad('WishPlaceErrorProposed', {code: 'WISHLIST_DUPLICATE', existingItemId: ''});
  for (const code of ['NOT_FOUND', 'RESULT_NOT_FOUND', 'WISHLIST_ALREADY_MATCHED']) {
    bad('WishPlaceErrorProposed', {code, existingItemId: 'w-9'});
  }
  bad('WishPlaceErrorProposed', {code: 'PROVIDER_DOWN'});
});
