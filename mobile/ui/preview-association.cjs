// Preview of #401 booking associations (contract BookingAssociation, proposed unlink endpoint).
// One synthetic lodging arrives auto-linked to the sample trip; unlinking keeps it in the inbox.
const fail = (status, message) => Object.assign(new Error(message), {status});
const AUTO_ITEM = {
  id: 'inb-hotel-auto', receivedAt: '2026-12-06T09:10:00Z', kind: 'lodging',
  summary: 'فندق البوسفور، إسطنبول، 20–21 ديسمبر', status: 'pending_link', sourceRef: 'forward:synthetic-3', suggestedMatch: null,
  extracted: {kind: 'lodging', title: 'فندق البوسفور', city: 'إسطنبول', country: 'تركيا', startDate: '2026-12-20', endDate: '2026-12-21', startTime: 900, endTime: 720, from: null, to: null, travelers: 2, method: 'structured_markup', unverifiedFields: []},
  tripSuggestion: null,
  association: {state: 'auto_linked_needs_review', candidates: [{tripId: 'trip-ist', baseRevision: 2, reason: 'lodging_overlap'}], issues: [], reviewRequired: true, associationRevision: 1},
};
function seedAssociations(inbox) {
  if (inbox.items.some(i => i.id === AUTO_ITEM.id)) return inbox;
  return {...inbox, items: [structuredClone(AUTO_ITEM), ...inbox.items]};
}
const READ = /^\/me\/booking-inbox\/([^/]+)\/association$/;
const linkable = a => ['auto_linked_needs_review', 'ambiguous_needs_review'].includes(a?.state);
// GET …/association: the item and its current token, also for an item the review refuses
// (cancelled, missing fields) — unlinking never depends on review eligibility.
function read(inbox, path, token) {
  const m = READ.exec(path);
  if (!m) return undefined;
  const item = inbox.items.find(i => i.id === decodeURIComponent(m[1]));
  if (!item) throw fail(404, 'غير موجود');
  if (item.status !== 'pending_link' || !linkable(item.association)) throw fail(409, 'لا ارتباط تلقائي لفكّه');
  // The projection proposed for the contract (BookingAssociationRead): only what unlinking needs.
  return {item: {id: item.id, status: item.status, association: structuredClone(item.association)}, reviewToken: token};
}
const UNLINK = /^\/me\/booking-inbox\/([^/]+)\/association\/unlink$/;
function unlink(inbox, path, body, token) {
  const m = UNLINK.exec(path);
  if (!m) return undefined;
  const id = decodeURIComponent(m[1]);
  const item = inbox.items.find(i => i.id === id);
  if (!item) throw fail(404, 'غير موجود');
  const a = item.association;
  if (!linkable(a) || body?.associationRevision !== a.associationRevision || body.reviewToken !== token || body.confirm !== true) throw fail(409, 'تغيّر الارتباط');
  const association = {state: 'unlinked_by_traveler', candidates: [], issues: [], reviewRequired: true, associationRevision: a.associationRevision + 1};
  return {inbox: {...inbox, items: inbox.items.map(i => i.id === id ? {...i, association} : i)}, receipt: {id, association, itineraryChanged: false, providerMutation: false}};
}
module.exports = {seedAssociations, read, unlink, AUTO_ITEM};
