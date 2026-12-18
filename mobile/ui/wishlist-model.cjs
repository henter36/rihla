// Trip wishlist (contract Wishlist, proposed): places the traveler wants without a slot yet.
// It is the candidate source for "جد له وقتًا" (placement-options); it never edits the program.
const {duration} = require('./day-model.cjs');

const SOURCE = {placement: 'من «أين نضعه؟»', manual: 'أضفته بنفسك', discovery: 'من الاكتشاف'};

function wishlistView(wishlist) {
  const items = (wishlist?.items ?? []).map(i => ({
    id: i.id,
    title: i.title,
    detail: [i.place !== i.title ? i.place : null, duration(i.duration), i.note].filter(Boolean).join(' · '),
    source: SOURCE[i.source] ?? null,
  }));
  return {available: !!wishlist, count: items.length, items, empty: 'لا أماكن في قائمة الرغبات. أضف ما تريد زيارته ثم اطلب له أفضل وقت.'};
}

// Wishlist item → PlacementRequest.candidate.
function toCandidate(item) {
  return {candidateId: item.candidateId ?? null, title: item.title, place: item.place, duration: Number.isInteger(item.duration) ? item.duration : 60, openingWindows: []};
}

// #605 (contract #682): the wishlist branch of placement-options. The phone sends ids and
// revisions only; the server holds the visit hours. Consent is per wish and per request.
function toPlacementRequest(item, {baseRevision, wishlistRevision}, consent = false) {
  return {baseRevision, wishlistRevision, wishlistItemId: item.id, ...(consent ? {locationConsent: true} : {})};
}

// #605: a route-approve reply for a wishlist proposal counts as saved only when it is the receipt of
// this very attempt (contract RouteReviewedSaveWishlistProposed). Anything else is not a success:
// the app keeps the same requestId so a retry recovers the real outcome.
const RECEIPT_UNCLEAR = 'لم نتأكد من نتيجة الحفظ. أعد المحاولة؛ نسترجع نتيجة الطلب نفسه دون إضافة ثانية.';
function isOwnReceipt(reply, {requestId, wishItemId, wishlistRevision}) {
  if (reply == null) return false;
  return reply.status === 'schedule_saved_after_route_review' && reply.requestId === requestId &&
    reply.removedWishlistItemId === wishItemId && Number.isInteger(reply.wishlistRevision) && reply.wishlistRevision > wishlistRevision &&
    Number.isInteger(reply.trip?.revision);
}

// Only the latest find-a-time request may change the sheet. start() returns a check for that
// request; cancel() (sheet closed, trip changed) makes every earlier check false.
function latestGate() {
  let seq = 0;
  return {start() { const mine = ++seq; return () => mine === seq; }, cancel() { seq += 1; }};
}
// The reply must answer this request: same wish and the revisions it was asked with.
function answersRequest(result, item, asked) {
  if (result == null) return false;
  return result.wishlistItemId === item.id && result.wishlistRevision === asked.wishlistRevision && result.baseRevision === asked.baseRevision;
}

// Placement candidate → WishlistAdd.item (exact contract fields).
function toWishlistItem(candidate, source = 'placement') {
  return {title: candidate.title, place: candidate.place, duration: Number.isInteger(candidate.duration) ? candidate.duration : null, candidateId: candidate.candidateId ?? null, note: null, source};
}

function contains(wishlist, candidate) {
  const key = c => `${String(c.title).trim()}|${String(c.place).trim()}`;
  return (wishlist?.items ?? []).some(i => key(i) === key(candidate));
}

// The server reports only an Arabic message, so a full list is told apart by its size (limit 100, #164).
const WISHLIST_LIMIT = 100;
function wishlistError(error, wishlist) {
  if (error?.status === 409 && (wishlist?.items?.length ?? 0) >= WISHLIST_LIMIT) return `القائمة ممتلئة (${WISHLIST_LIMIT} مكان)؛ احذف مكانًا ثم أضف الجديد.`;
  if (error?.status === 409) return 'تغيّرت القائمة أو المكان موجود فيها؛ حدّثناها.';
  if (error?.status === 404 || error?.status === 405) return 'قائمة الرغبات غير متاحة من الخادم بعد.';
  if (error?.offline) return 'لا اتصال؛ لم تتغير القائمة.';
  return 'تعذر تحديث قائمة الرغبات.';
}

// The add button is offered only when the server list is loaded, not full, and lacks this place.
function canAdd(wishlist, candidate) {
  return !!wishlist && (wishlist.items?.length ?? 0) < WISHLIST_LIMIT && !contains(wishlist, candidate);
}

module.exports = {wishlistView, toCandidate, toPlacementRequest, isOwnReceipt, RECEIPT_UNCLEAR, latestGate, answersRequest, toWishlistItem, contains, canAdd, wishlistError, WISHLIST_LIMIT};
