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

// Placement candidate → WishlistAdd.item (exact contract fields).
function toWishlistItem(candidate, source = 'placement') {
  return {title: candidate.title, place: candidate.place, duration: Number.isInteger(candidate.duration) ? candidate.duration : null, candidateId: candidate.candidateId ?? null, note: null, source};
}

function contains(wishlist, candidate) {
  const key = c => `${String(c.title).trim()}|${String(c.place).trim()}`;
  return (wishlist?.items ?? []).some(i => key(i) === key(candidate));
}

function wishlistError(error) {
  if (error?.status === 409) return 'تغيّرت القائمة أو المكان موجود فيها؛ حدّثناها.';
  if (error?.status === 404 || error?.status === 405) return 'قائمة الرغبات غير متاحة من الخادم بعد.';
  if (error?.offline) return 'لا اتصال؛ لم تتغير القائمة.';
  return 'تعذر تحديث قائمة الرغبات.';
}

module.exports = {wishlistView, toCandidate, toWishlistItem, contains, wishlistError};
