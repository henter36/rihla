// App-level acceptance over real loopback HTTP (#422/#432 against #434): the app's own
// API source and mail-model drive the owned fixture's association routes, as the
// «افكّ الربط» button does. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {createOwnedSessionFixture} from '../server/owned-session-fixture.mjs';
import {ingestBookingMail} from '../server/booking-inbox.mjs';
import {assertSchema} from './contract-response-check.mjs';
const require = createRequire(import.meta.url);
const {withBookingRefresh} = require('../mobile/ui/booking-refresh.cjs');
const mm = require('../mobile/ui/mail-model.cjs');
const {createApiSource} = require('../mobile/ui/api-source.cjs');

const now = Date.parse('2027-01-01T08:00:00Z'), domain = 'mail.rihla.invalid';
const trip = {id: 'trip', revision: 1, destination: 'Madrid', routes: [], days: ['2027-01-15', '2027-01-16', '2027-01-17', '2027-01-18'].map((date, i) => ({id: 'd' + i, date, zone: 'Europe/Madrid', start: 540, end: 1140, startPlace: 'Base', endPlace: 'Base', mode: 'walk', activities: []}))};
const hotel = {'@context': 'https://schema.org', '@type': 'LodgingReservation', reservationNumber: 'SYNTHETIC-PRIVATE', reservationStatus: 'ReservationCancelled', reservationFor: {'@type': 'Hotel', name: 'Hotel Sol', address: {addressLocality: 'Madrid'}}, checkinTime: '2027-01-15', checkoutTime: '2027-01-17'};
const names = id => (id === 'trip' ? 'مدريد' : id);

async function setup(t) {
  const f = createOwnedSessionFixture({privacyClock: () => now, bookingAssociationPreview: true});
  f.server.listen(0, '127.0.0.1');
  await once(f.server, 'listening');
  t.after(() => new Promise(resolve => f.server.close(resolve)));
  const [a, b] = f.accounts, base = 'http://127.0.0.1:' + f.server.address().port;
  return {f, a, app: createApiSource({base, token: a.token}), other: createApiSource({base, token: b.token})};
}
function seed(f, owner) {
  return f.inspectOwner(owner.id, (store, path) => {
    store.create(structuredClone(trip));
    const alias = store.issueBookingMailAlias(null, domain);
    const db = new DatabaseSync(path);
    try {
      ingestBookingMail(db, {recipient: alias.address, deliveryId: 'synthetic-mail', channel: 'forward', issuerKey: 'synthetic', html: '<script type="application/ld+json">' + JSON.stringify(hotel) + '</script>'}, {domain, key: Buffer.alloc(32, 8), clock: () => now, prepareAssociations: true});
      return store.listBookingInboxItems()[0].id;
    } finally {
      db.close();
    }
  });
}
const itemPath = id => `/me/booking-inbox/${encodeURIComponent(id)}/association`;

test('the app shows an automatic link as needing confirmation, then unlinks it over real HTTP', async t => {
  const {f, a, app} = await setup(t), id = seed(f, a);
  const first = mm.receivedView(await app.get('/me/booking-inbox'), 5, names).items[0];
  assert.equal(first.id, id);
  assert.equal(first.status, 'رُبط تلقائيًا برحلة «مدريد» · يحتاج تأكيدًا');
  assert.equal(first.unlink, 'افكّ الربط');
  assert.ok(first.issues.includes('الرسالة تذكر إلغاء الحجز'));
  assert.equal(first.reviewable, false, 'a cancelled booking is never offered for linking review');

  // Same two calls as use-mail.js onUnlink.
  const read = await app.get(itemPath(id));
  assertSchema('BookingAssociationRead', read);
  const body = mm.unlinkBody(read);
  assertSchema('BookingAssociationUnlink', body);
  const before = f.inspectOwner(a.id, store => store.get('trip'));
  const receipt = await app.post(itemPath(id) + '/unlink', body);
  assertSchema('BookingAssociationUnlinkReceipt', receipt);
  assert.equal(receipt.association.state, 'unlinked_by_traveler');
  assert.equal(receipt.providerMutation, false);
  assert.equal(receipt.itineraryChanged, false);
  assert.deepEqual(f.inspectOwner(a.id, store => store.get('trip')), before, 'unlinking never touches the program');

  const after = mm.receivedView(await app.get('/me/booking-inbox'), 5, names).items[0];
  assert.equal(after.status, 'فككتَ ربطه؛ لن نربطه تلقائيًا مرة أخرى');
  assert.equal(after.cta, 'اربطه يدويًا');
  assert.equal(after.unlink, null);
  assert.throws(() => mm.unlinkBody({...read, item: {...read.item, association: receipt.association}}), /لا ارتباط تلقائي/);
});

test('a stale unlink and another traveler both get the app’s plain message, not a silent success', async t => {
  const {f, a, app, other} = await setup(t), id = seed(f, a);
  const read = await app.get(itemPath(id));
  const tripNow = f.inspectOwner(a.id, store => store.get('trip'));
  f.inspectOwner(a.id, store => assert.equal(store.save({...tripNow, revision: 2}, 1), true));
  const events = [];
  const stale = await withBookingRefresh(
    () => { events.push('post'); return app.post(itemPath(id) + '/unlink', mm.unlinkBody(read)); },
    () => events.push('close'),
    async () => {
      events.push('reload');
      const inbox = await app.get('/me/booking-inbox');
      assert.equal(inbox.items[0].association.candidates[0].baseRevision, 2);
    },
  ).then(() => null, e => e);
  assert.deepEqual(events, ['post', 'close', 'reload']);
  assert.equal(stale?.status, 409);
  assert.equal(mm.mailError(stale), 'تغيّر الحجز أو الرحلة. راجع التفاصيل من جديد قبل التأكيد.');
  const foreign = await other.get(itemPath(id)).then(() => null, e => e);
  assert.equal(foreign?.status, 404);
  assert.equal(mm.receivedView(await other.get('/me/booking-inbox')), null);
  // After refreshing, the same button works.
  const fresh = await app.get(itemPath(id));
  assert.equal((await app.post(itemPath(id) + '/unlink', mm.unlinkBody(fresh))).association.state, 'unlinked_by_traveler');
});
