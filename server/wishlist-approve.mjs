// #605: route-approve for a proposal that places a wishlist item. One transaction saves the schedule,
// removes only that item, bumps both revisions, drops the item's visit-hours evidence and records the
// receipt. Order: ownership (the caller found the trip and proposal for this owner), then the receipt,
// then staleness. Not wired to HTTP yet: contract #682 is proposed.
import {createHash} from 'node:crypto';
import {datesNeedingCheck, usableWindows, wishlistEvidenceFingerprint} from './wishlist-evidence.mjs';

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

// The boundary is a civil date, not a wall-clock duration. Search for the
// first instant at or beyond that local date, including zones where daylight
// saving skips local midnight. No UTC approximation or inferred offset.
function localDateBoundary(date, zone) {
  const fmt = new Intl.DateTimeFormat('en-CA', {timeZone:zone, year:'numeric', month:'2-digit', day:'2-digit'});
  const center = Date.parse(date + 'T00:00:00Z');
  let low = center - 2 * DAY, high = center + 2 * DAY;
  if (fmt.format(low) >= date || fmt.format(high) < date) throw fail('RECEIPT_INVALID', 500);
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (fmt.format(middle) < date) low = middle;
    else high = middle;
  }
  return high;
}

// Kept until the trip's last local date ends, plus 30 civil days.
export function receiptExpiry(trip) {
  const last = trip.days.toSorted((a, b) => a.date.localeCompare(b.date)).at(-1);
  if (!last || typeof last.zone !== 'string' || !last.zone) throw fail('RECEIPT_INVALID', 500);
  const expiresDate = new Date(Date.parse(last.date + 'T00:00:00Z') + (1 + RETAIN_DAYS) * DAY).toISOString().slice(0, 10);
  return localDateBoundary(expiresDate, last.zone);
}

const changed = () => fail('EVIDENCE_CHANGED', 409);
const findActivity = (trip, id) => trip.days.flatMap(d => d.activities.map(a => ({day:d, activity:a}))).filter(x => x.activity.id === id);

// The internal proposal is bound to the exact accepted evidence and the inserted
// activity. This is not a new client field. A missing binding is never approval.
function checkSelectedEvidence(store, trip, proposal, item, now) {
  const binding = proposal.wishlistPlacement;
  const e = store.readWishlistEvidence(trip.id, item.id);
  if (!binding || !e || e.tripId !== trip.id ||
      binding.evidenceFingerprint !== wishlistEvidenceFingerprint(e)) throw changed();
  const selected = findActivity(proposal.next, binding.activityId);
  if (selected.length !== 1 || findActivity(trip, binding.activityId).length) throw changed();
  const {day, activity} = selected[0];
  const oldDay = trip.days.find(d => d.id === binding.dayId);
  if (!oldDay || day.id !== oldDay.id || day.date !== oldDay.date || day.zone !== oldDay.zone) throw changed();
  if (activity.title !== item.title || activity.place !== item.place || activity.duration !== (item.duration ?? 60)) throw changed();
  if (!int(activity.start) || !int(activity.duration) || !activity.duration || activity.start + activity.duration > 1440) throw changed();
  if (datesNeedingCheck(e, [day.date], now, day.zone).length) throw changed();
  if (!usableWindows(e, [day.date]).some(w => w.start <= activity.start && w.end >= activity.start + activity.duration)) throw changed();
}

// store: the owned store (saveRouteReviewed with its transaction hook, readWishlist,
// removeWishlistItemInTransaction, removeWishlistEvidence, findWishlistReceipt and
// insertWishlistReceiptInTransaction). routeReviews: the existing
// service. The selected evidence is checked before route approval and inside the
// same SQLite transaction; the route-review service binds the complete proposal.
export function approveFromWishlist({store, routeReviews, trip, proposalId, proposal, input, now}) {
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
  const item = wishlist.items.find(i => i.id === itemId);
  if (!item) throw fail('STALE_REVISION', 409);
  checkSelectedEvidence(store, trip, proposal, item, now);
  let reply = null;
  const alsoInTransaction = approved => {
    // An evidence replacement between the first check and BEGIN IMMEDIATE must
    // roll back the schedule write as well as the wishlist and receipt.
    checkSelectedEvidence(store, trip, proposal, item, now);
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
