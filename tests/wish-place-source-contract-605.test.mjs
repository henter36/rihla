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

test('saved label: each field keeps its own independent source; nothing stored from Google', () => {
  const items = ex.readWithPlaces.response.items;
  const w1 = items.find(item => item.id === 'w-1');
  ok('WishPlaceSavedLabelProposed', w1.savedLabel);
  assert.notEqual(w1.savedLabel.name.source, w1.savedLabel.address.source);
  const field = w1.savedLabel.name;
  for (const source of ['google_places', 'traveler']) bad('WishPlaceSavedLabelProposed', {...w1.savedLabel, name: {...field, source}});
  bad('WishPlaceSavedLabelProposed', {...w1.savedLabel, address: {...w1.savedLabel.address, value: '   '}});
  bad('WishPlaceSavedLabelProposed', {...w1.savedLabel, name: {...field, reviewBeforePublic: true}});
  bad('WishPlaceSavedLabelProposed', {...w1.savedLabel, location: {lat: 1, lng: 2}});
  bad('WishPlaceSavedLabelProposed', {...w1.savedLabel, name: {...field, attribution: {name: 'x', url: 'http://example.test'}}});
  ok('WishPlaceSavedLabelProposed', {name: field, address: null});
  const idOnly = items.find(item => item.kind === 'place' && item.savedLabel === null && item.savedPhotos.length === 0);
  ok('WishlistPlaceItemProposed', idOnly);
  const noLabel = {...w1};
  delete noLabel.savedLabel;
  bad('WishlistPlaceItemProposed', noLabel);
  // The old read shows the saved name and the neutral label only for the missing field.
  ok('WishlistItem', ex.readWithPlaces.legacyReadOfLabeledItem);
  const w4 = items.find(item => item.id === 'w-4');
  assert.equal(ex.readWithPlaces.legacyReadOfLabeledItem.title, w4.savedLabel.name.value);
  assert.equal(w4.savedLabel.address, null);
  assert.equal(ex.readWithPlaces.legacyReadOfLabeledItem.place, 'مكان محفوظ');
  // A field that needs attribution is not shown by the old read, which cannot carry it.
  const legacyAttributed = ex.readWithPlaces.legacyReadOfAttributedField;
  ok('WishlistItem', legacyAttributed);
  bad('WishlistItem', {...legacyAttributed, attribution: w1.savedLabel.address.attribution});
  assert.notEqual(w1.savedLabel.address.attribution, null);
  assert.equal(legacyAttributed.place, 'مكان محفوظ');
  assert.equal(legacyAttributed.title, w1.savedLabel.name.value);
  // A revoked right removes only the affected field and photo, never the wish.
  ok('WishlistPlaceItemProposed', ex.afterRightRevoked.item);
  assert.equal(ex.afterRightRevoked.item.savedLabel.address, null);
  assert.equal(ex.afterRightRevoked.item.id, 'w-1');
});

test('saved photos: rights per action; stored file or source link; independent of the name; no Google photos', () => {
  const items = ex.readWithPlaces.response.items;
  const w1 = items.find(item => item.id === 'w-1');
  const [stored, link] = w1.savedPhotos;
  ok('WishPlaceSavedPhotoProposed', stored);
  ok('WishPlaceSavedPhotoProposed', link);
  bad('WishPlaceSavedPhotoProposed', {...stored, source: 'google_places'});
  bad('WishPlaceSavedPhotoProposed', {...stored, rights: {...stored.rights, binary: false}});
  bad('WishPlaceSavedPhotoProposed', {...link, rights: {...link.rights, binary: true}});
  bad('WishPlaceSavedPhotoProposed', {...link, contentHash: 'a'.repeat(64)});
  bad('WishPlaceSavedPhotoProposed', {...link, url: 'data:image/png;base64,AA=='});
  // A stored photo is an owned asset path, never an absolute or data URL (GPT review on 596ef38).
  for (const url of ['https://elsewhere.test/p.jpg', 'data:image/svg+xml,<svg onload=x>', '/assets/wishlist/' + 'a'.repeat(100000),
    '/assets/wishlist/short', '/assets/wishlist/../secret1234567890', '//elsewhere.test/assets/wishlist/abcdefghijklmnop']) {
    bad('WishPlaceSavedPhotoProposed', {...stored, url});
    bad('WishPlaceSavedPhotoProposed', {...stored, thumbUrl: url});
  }
  ok('WishPlaceSavedPhotoProposed', {...link, url: 'https://elsewhere.test/p.jpg'});
  bad('WishPlaceSavedPhotoProposed', {...stored, rights: {...stored.rights, display: false}});
  bad('WishPlaceSavedPhotoProposed', {...stored, authors: []});
  bad('WishPlaceSavedPhotoProposed', {...stored, contentHash: 'abc'});
  bad('WishPlaceSavedPhotoProposed', {...stored, license: {name: '   ', url: null}});
  bad('WishPlaceSavedPhotoProposed', {...stored, reviewBeforePublic: true});
  // Photos stand without a name (GPT review on 84945e1).
  const photosOnly = items.find(item => item.savedLabel === null && item.savedPhotos.length > 0);
  ok('WishlistPlaceItemProposed', photosOnly);
  // Every stored photo in the examples has a unique content hash within its wish.
  for (const item of items.filter(i => i.kind === 'place')) {
    const hashes = item.savedPhotos.map(ph => ph.contentHash).filter(Boolean);
    assert.equal(new Set(hashes).size, hashes.length, item.id);
  }
  bad('WishlistPlaceItemProposed', {...w1, savedPhotos: new Array(13).fill(stored)});
  const noPhotos = {...w1};
  delete noPhotos.savedPhotos;
  bad('WishlistPlaceItemProposed', noPhotos);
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
  for (const key of ['url', 'thumbUrl', 'rights']) bad('WishlistExportItemProposed', {...place, savedPhotos: [{...ref, [key]: 'https://example.test/p.jpg'}]});
  bad('WishlistExportItemProposed', {...text, savedPhotos: [ref]});
  const linkRef = place.savedPhotos.find(photo => photo.availability === 'link');
  bad('WishlistExportItemProposed', {...place, savedPhotos: [{...ref, contentHash: null}]});
  bad('WishlistExportItemProposed', {...place, savedPhotos: [{...linkRef, contentHash: 'a'.repeat(64)}]});
  // The export is complete: the response cap does not cut it.
  const many = Array.from({length: 13}, (_, n) => ({...ref, id: 'ph-x' + n, contentHash: n.toString(16).padStart(64, '0')}));
  ok('WishlistExportItemProposed', {...place, savedPhotos: many});
  assert.equal(place.savedLabel.address.source, 'open_data');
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
