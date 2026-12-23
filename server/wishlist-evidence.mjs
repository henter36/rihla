// #605: visit-hours evidence for wishlist items, and the find-a-time branch keyed by wishlistItemId.
// Evidence is written by the server only, from a trusted research or organizer record; it is never
// read from a traveler request. Hours do not prove tickets are available. Not wired to HTTP yet:
// contract #682 is proposed. Owner decisions (18 Dec): hours stay valid 14 days from checkedAt; a
// date needs its own check when it is 7 local days away or less, or is a holiday or special season,
// or its holiday status is unknown (the model researches holidays and seasons).
import {createHash} from 'node:crypto';
import {PLACE_LABEL_UNAVAILABLE} from './wishlist-saved-label.mjs';

const DAY = 86400000;
export const EVIDENCE_LIMITS = Object.freeze({maxAgeDays: 14, nearDays: 7, maxWindows: 180, maxDays: 180});
const fail = (code, status) => Object.assign(new Error(code), {code, status});
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const only = (x, keys) => object(x) && Object.keys(x).every(k => keys.includes(k));
const text = (x, max) => typeof x === 'string' && x.trim().length > 0 && x.length <= max && !/[\x00-\x1f\x7f]/.test(x);
const int = (x, lo, hi) => Number.isSafeInteger(x) && x >= lo && x <= hi;
const isDate = x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && new Date(x + 'T00:00:00Z').toISOString().slice(0, 10) === x;
const SOURCES = new Set(['model_research', 'organizer_record']);
const STATUS = new Set(['open', 'closed', 'unproven']);
const KINDS = new Set(['regular', 'holiday', 'season', 'unknown']);

function zoneOK(zone) {
  try { new Intl.DateTimeFormat('en-CA', {timeZone: zone}); return text(zone, 100); } catch { return false; }
}
function localDate(at, zone) {
  return new Intl.DateTimeFormat('en-CA', {timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'}).format(at);
}
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);
const invalid = () => fail('EVIDENCE_INVALID', 500);

function validDays(days) {
  return object(days) && Object.keys(days).length <= EVIDENCE_LIMITS.maxDays &&
    Object.entries(days).every(([d, r]) => isDate(d) && only(r, ['status', 'kind']) && STATUS.has(r.status) && KINDS.has(r.kind));
}
function validWindows(windows, days) {
  return Array.isArray(windows) && windows.length <= EVIDENCE_LIMITS.maxWindows &&
    windows.every(w => only(w, ['date', 'start', 'end']) && isDate(w.date) && int(w.start, 0, 1439) && int(w.end, w.start + 1, 1440) && days[w.date]?.status === 'open');
}

// Internal record, bound to one trip and its zone. days holds, for every date of the check, whether
// open or closed hours were proven by a cited source ('unproven' otherwise) and the day kind, which is
// 'unknown' unless the holiday or season status itself was cited. One checkedAt covers every date.
export function validateEvidence(raw) {
  const keys = ['sourceKind', 'sourceRef', 'version', 'tripId', 'checkedAt', 'timeZone', 'windows', 'days'];
  if (!only(raw, keys) || Object.keys(raw).length !== keys.length) throw invalid();
  if (!SOURCES.has(raw.sourceKind) || !text(raw.sourceRef, 500) || !int(raw.version, 1, Number.MAX_SAFE_INTEGER) || !text(raw.tripId, 256)) throw invalid();
  if (typeof raw.checkedAt !== 'string' || !Number.isFinite(Date.parse(raw.checkedAt)) || new Date(raw.checkedAt).toISOString() !== raw.checkedAt) throw invalid();
  if (!zoneOK(raw.timeZone) || !validDays(raw.days) || !validWindows(raw.windows, raw.days)) throw invalid();
  return {...raw, windows: raw.windows.map(w => ({...w})), days: Object.fromEntries(Object.entries(raw.days).map(([d, r]) => [d, {...r}]))};
}

// A stable internal proof binds the exact evidence accepted during placement to
// approval; object key insertion order is not a semantically different record.
function canonical(value) {
  if (Array.isArray(value)) return value.map(item => canonical(item));
  if (object(value)) return Object.fromEntries(Object.keys(value).sort((a,b) => a.localeCompare(b)).map(k => [k, canonical(value[k])]));
  return value;
}
export function wishlistEvidenceFingerprint(evidence) {
  return createHash('sha256').update(JSON.stringify(canonical(validateEvidence(evidence)))).digest('hex');
}

// What a traveler-facing read returns: no source reference, version, trip or day flags.
export const publicEvidence = e => e && {sourceKind: e.sourceKind, checkedAt: e.checkedAt, timeZone: e.timeZone, windows: e.windows.map(w => ({...w}))};

// Which visit dates need a check before a time is suggested. Empty array: the evidence is usable.
// A check counts for the near window only if it ran once the date was 7 local days away or less, so an
// older check never stands in for it; after one, it is not repeated on every press. Every check is
// date-specific (hours and day kind cited per date), which covers holidays and seasons; a day whose
// kind stays unknown keeps its hours out of placement (usableWindows) instead of being trusted.
export function datesNeedingCheck(evidence, dates, now, zone = evidence.timeZone) {
  const checked = Date.parse(evidence.checkedAt);
  if (zone !== evidence.timeZone || now - checked > EVIDENCE_LIMITS.maxAgeDays * DAY || checked > now) return [...dates];
  const today = localDate(now, evidence.timeZone);
  const checkedDay = localDate(checked, evidence.timeZone);
  const near = d => daysBetween(today, d) <= EVIDENCE_LIMITS.nearDays;
  const checkedWhenNear = d => daysBetween(checkedDay, d) <= EVIDENCE_LIMITS.nearDays;
  return dates.filter(d => {
    const rec = evidence.days[d];
    if (!rec) return true;
    return near(d) && !checkedWhenNear(d);
  });
}

// Windows a placement may use: proven open hours on a day whose kind is known. An unknown-kind day
// keeps its hours out of placement until the kind is cited; no window is ever guessed.
export function usableWindows(evidence, dates) {
  return evidence.windows.filter(w => dates.includes(w.date) && evidence.days[w.date]?.kind !== 'unknown');
}

export function initializeWishlistEvidence(db, owned) {
  const table = owned ? 'owned_wishlist_evidence' : 'trip_wishlist_evidence';
  db.exec(`CREATE TABLE IF NOT EXISTS ${table}(
 owner_id TEXT NOT NULL,trip_id TEXT NOT NULL,item_id TEXT NOT NULL,body TEXT NOT NULL,
 PRIMARY KEY(owner_id,trip_id,item_id));`);
}

export function wishlistEvidenceAccess(db, ownerId, {owned}) {
  const table = owned ? 'owned_wishlist_evidence' : 'trip_wishlist_evidence';
  const listTable = owned ? 'owned_wishlists' : 'trip_wishlists';
  const select = db.prepare(`SELECT body FROM ${table} WHERE owner_id=? AND trip_id=? AND item_id=?`);
  const upsert = db.prepare(`INSERT INTO ${table}(owner_id,trip_id,item_id,body) VALUES(?,?,?,?) ON CONFLICT(owner_id,trip_id,item_id) DO UPDATE SET body=excluded.body`);
  const remove = db.prepare(`DELETE FROM ${table} WHERE owner_id=? AND trip_id=? AND item_id=?`);
  return {
    read(tripId, itemId) {
      const row = select.get(ownerId, tripId, itemId);
      if (!row) return null;
      const value = validateEvidence(JSON.parse(row.body));
      return value.tripId === tripId ? value : null;
    },
    // Called only by trusted server code (research binding or a refresh), never with request data.
    write(tripId, itemId, evidence, expectedWishlistRevision) {
      const value = validateEvidence(evidence);
      if (value.tripId !== tripId) throw invalid();
      const body = JSON.stringify(value);
      if (expectedWishlistRevision === undefined) {
        upsert.run(ownerId, tripId, itemId, body);
      } else {
        // Refresh completion can race with removal or matching an old wish.
        // The CAS check and write must be a single SQL statement.
        if (!int(expectedWishlistRevision, 1, Number.MAX_SAFE_INTEGER)) throw invalid();
        const guarded = db.prepare(`INSERT INTO ${table}(owner_id,trip_id,item_id,body)
          SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM ${listTable} w, json_each(w.body) item
          WHERE w.owner_id=? AND w.trip_id=? AND w.revision=? AND json_extract(item.value,'$.id')=?)
          ON CONFLICT(owner_id,trip_id,item_id) DO UPDATE SET body=excluded.body`);
        if (guarded.run(ownerId,tripId,itemId,body,ownerId,tripId,expectedWishlistRevision,itemId).changes!==1) throw fail('STALE_REVISION',409);
      }
      return value;
    },
    remove(tripId, itemId) { remove.run(ownerId, tripId, itemId); },
  };
}

// The new placement-options body. Ownership is checked by the caller's readWishlist before this runs.
export function validateWishlistPlacement(input) {
  if (!only(input, ['baseRevision', 'wishlistRevision', 'wishlistItemId', 'locationConsent'])) throw fail('PLACEMENT_INPUT_INVALID', 400);
  const {baseRevision, wishlistRevision, wishlistItemId, locationConsent} = input;
  if (!int(baseRevision, 0, Number.MAX_SAFE_INTEGER) || !int(wishlistRevision, 0, Number.MAX_SAFE_INTEGER) || !text(wishlistItemId, 256)) throw fail('PLACEMENT_INPUT_INVALID', 400);
  if (locationConsent !== undefined && locationConsent !== true) throw fail('PLACEMENT_INPUT_INVALID', 400);
  return {baseRevision, wishlistRevision, wishlistItemId, locationConsent: locationConsent === true};
}

// A trusted refresh adapter can still return an incorrect/stale record. Validate
// against the requested trip before overwriting its previous evidence.
function checkedRefresh(raw, trip, dates, now, zone) {
  const next = validateEvidence(raw);
  if (next.tripId !== trip.id || next.timeZone !== zone ||
      Object.keys(next.days).length !== new Set(dates).size || dates.some(d => !Object.hasOwn(next.days, d)) ||
      datesNeedingCheck(next, dates, now, zone).length) throw invalid();
  const proven = Object.entries(next.days).some(([date, day]) =>
    day.status === 'closed' || (day.status === 'open' && next.windows.some(w => w.date === date)));
  if (!proven) throw invalid();
  return next;
}

function tripZone(trip) {
  const zones = new Set(trip.days.map(d => d.zone));
  return zones.size === 1 ? [...zones][0] : null;
}

// Resolves a wishlist item to a placement candidate with server-held windows. refresh(item, dates,
// {locationConsent, previous, timeZone, tripId}) is an injected trusted checker (the model's research
// in production, a fixture in tests); it returns new internal evidence or throws. An unknown-outcome
// refresh is not retried here. The item's source is client-influenced, so it never waives consent:
// any search needs the trip's location consent or this request's explicit consent.
export async function wishlistCandidate({trip, wishlist, evidence, input, now, tripLocationConsent, refresh, clock = () => now}) {
  const req = validateWishlistPlacement(input);
  if (wishlist.tripId !== trip.id) throw fail('NOT_FOUND', 404);
  const item = wishlist.items.find(i => i.id === req.wishlistItemId);
  if (!item) throw fail('NOT_FOUND', 404);
  if (req.wishlistRevision !== wishlist.revision || req.baseRevision !== trip.revision) throw fail('STALE_REVISION', 409);
  // The neutral text of an unlabeled place is not a query and must not enter a schedule.
  // Resolving such a place by its ID is a separate step, so no search is spent here.
  if ([item.title, item.place].includes(PLACE_LABEL_UNAVAILABLE)) return {item, status: 'refresh_failed', candidate: null};
  const zone = tripZone(trip);
  if (!zone) return {item, status: 'refresh_failed', candidate: null};
  const dates = trip.days.map(d => d.date);
  const stored = evidence.read(trip.id, item.id);
  const due = stored?.tripId === trip.id ? datesNeedingCheck(stored, dates, now, zone) : dates;
  let current = stored, status = 'fresh';
  if (due.length) {
    if (!tripLocationConsent && !req.locationConsent) return {item, status: 'consent_required', candidate: null};
    try {
      // Check every trip date at once: the new checkedAt then holds for all of them.
      const raw = await refresh(item, dates, {locationConsent: req.locationConsent, previous: stored, timeZone: zone, tripId: trip.id});
      const checkedAt = clock();
      if (!Number.isFinite(checkedAt) || checkedAt < now) throw invalid();
      current = evidence.write(trip.id, item.id, checkedRefresh(raw, trip, dates, checkedAt, zone), req.wishlistRevision);
      status = 'refreshed';
    } catch {
      return {item, status: 'refresh_failed', candidate: null};
    }
  }
  const candidate = {candidateId: item.candidateId, title: item.title, place: item.place, duration: item.duration ?? 60, openingWindows: usableWindows(current, dates)};
  return {item, status, candidate, evidence: current, evidenceFingerprint: wishlistEvidenceFingerprint(current)};
}
