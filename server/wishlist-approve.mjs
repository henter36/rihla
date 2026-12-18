// #605: route-approve for a proposal that places a wishlist item. One transaction saves the schedule,
// removes only that item, bumps both revisions, drops the item's visit-hours evidence and records the
// receipt. Order: ownership (the caller found the trip and proposal for this owner), then the receipt,
// then staleness. Not wired to HTTP yet: contract #682 is proposed.
import {createHash} from 'node:crypto';

const DAY = 86400000;
const RETAIN_DAYS = 30;
const fail = (code, status) => Object.assign(new Error(code), {code, status});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const int = x => Number.isSafeInteger(x) && x >= 0;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function validateRouteApproveWishlist(input) {
  const keys = ['reviewId', 'requestId', 'baseRevision', 'wishlistRevision'];
  const ok = input !== null && typeof input === 'object' && !Array.isArray(input) &&
    Object.keys(input).length === keys.length && keys.every(k => k in input) &&
    typeof input.reviewId === 'string' && input.reviewId.length > 0 && input.reviewId.length <= 100 &&
    typeof input.requestId === 'string' && UUID.test(input.requestId) && int(input.baseRevision) && int(input.wishlistRevision);
  if (!ok) throw fail('PLACEMENT_INPUT_INVALID', 400);
  return {...input, requestId: input.requestId.toLowerCase()};
}

// Kept until the trip's last local date ends, plus 30 days.
export function receiptExpiry(trip) {
  const last = trip.days.map(d => d.date).toSorted((a, b) => a.localeCompare(b)).at(-1);
  return Date.parse(last + 'T00:00:00Z') + (1 + RETAIN_DAYS) * DAY;
}

// store: the owned store (saveRouteReviewed with its transaction hook, readWishlist,
// removeWishlistItemInTransaction, removeWishlistEvidence, findWishlistReceipt and
// insertWishlistReceiptInTransaction). routeReviews: the existing
// service. recheck(): optional; throws EVIDENCE_CHANGED when the hours behind the option changed.
export function approveFromWishlist({store, routeReviews, trip, proposalId, proposal, input, now, recheck}) {
  const req = validateRouteApproveWishlist(input);
  const itemId = proposal?.wishlistItemId;
  if (typeof itemId !== 'string' || !itemId) throw fail('PLACEMENT_INPUT_INVALID', 400);
  const fingerprint = hash([proposalId, hash(proposal), req.reviewId, req.baseRevision, req.wishlistRevision]);
  const receipt = store.findWishlistReceipt(trip.id, req.requestId, now);
  if (receipt) {
    if (receipt.fingerprint !== fingerprint) throw fail('REQUEST_MISMATCH', 409);
    return structuredClone(receipt.body);
  }
  const wishlist = store.readWishlist(trip.id);
  if (req.baseRevision !== trip.revision || req.wishlistRevision !== wishlist.revision) throw fail('STALE_REVISION', 409);
  if (!wishlist.items.some(i => i.id === itemId)) throw fail('STALE_REVISION', 409);
  recheck?.();
  let reply = null;
  const alsoInTransaction = approved => {
    const list = store.removeWishlistItemInTransaction(trip.id, itemId, req.wishlistRevision);
    store.removeWishlistEvidence(trip.id, itemId);
    reply = {
      status: 'schedule_saved_after_route_review', trip: approved, routeEvidencePersisted: false, routeRecheckRequired: true,
      note: 'حُفظ الموعد وأزيلت الرغبة في عملية واحدة. أعد مراجعة الانتقالات عند القراءة أو التغيير.',
      requestId: req.requestId, wishlistRevision: list.revision, removedWishlistItemId: itemId,
    };
    store.insertWishlistReceiptInTransaction(trip.id, req.requestId, fingerprint, reply, receiptExpiry(approved));
  };
  const save = (...args) => store.saveRouteReviewed(...args.slice(0, 7), alsoInTransaction);
  try {
    routeReviews.approve(trip, proposalId, proposal, req.reviewId, save);
  } catch (e) {
    // A twin request with the same body may have committed first: answer from its receipt.
    const twin = store.findWishlistReceipt(trip.id, req.requestId, now);
    if (twin?.fingerprint === fingerprint) return structuredClone(twin.body);
    throw e;
  }
  return structuredClone(reply);
}
