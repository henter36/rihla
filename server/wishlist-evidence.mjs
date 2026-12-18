// #605: visit-hours evidence for wishlist items, and the find-a-time branch keyed by wishlistItemId.
// Evidence is written by the server only, from a trusted research or organizer record; it is never
// read from a traveler request. Hours do not prove tickets are available. Not wired to HTTP yet:
// contract #682 is proposed. Owner decisions (18 Dec): hours stay valid 14 days from checkedAt; a
// date needs its own check when it is 7 local days away or less, or is a holiday or special season,
// or its holiday status is unknown (the model researches holidays and seasons).
const DAY = 86400000;
export const EVIDENCE_LIMITS = Object.freeze({maxAgeDays: 14, nearDays: 7, maxWindows: 180});
const fail = (code, status) => Object.assign(new Error(code), {code, status});
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const only = (x, keys) => object(x) && Object.keys(x).every(k => keys.includes(k));
const text = (x, max) => typeof x === 'string' && x.trim().length > 0 && x.length <= max && !/[\x00-\x1f\x7f]/.test(x);
const int = (x, lo, hi) => Number.isSafeInteger(x) && x >= lo && x <= hi;
const isDate = x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && new Date(x + 'T00:00:00Z').toISOString().slice(0, 10) === x;
const SOURCES = ['model_research', 'organizer_record'];
const SPECIAL = ['regular', 'holiday', 'season'];

function zoneOK(zone) {
  try { new Intl.DateTimeFormat('en-CA', {timeZone: zone}); return text(zone, 100); } catch { return false; }
}
function localDate(at, zone) {
  return new Intl.DateTimeFormat('en-CA', {timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'}).format(at);
}
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);

// Internal record. Public fields follow VisitWindowEvidenceProposed; sourceRef, version, verifiedDates
// and dayKinds stay on the server. A date missing from dayKinds has an unknown holiday status.
export function validateEvidence(raw) {
  const keys = ['sourceKind', 'sourceRef', 'version', 'checkedAt', 'timeZone', 'windows', 'verifiedDates', 'dayKinds'];
  if (!only(raw, keys) || !SOURCES.includes(raw.sourceKind) || !text(raw.sourceRef, 500) || !int(raw.version, 1, Number.MAX_SAFE_INTEGER)) throw fail('EVIDENCE_INVALID', 500);
  if (typeof raw.checkedAt !== 'string' || !Number.isFinite(Date.parse(raw.checkedAt)) || new Date(raw.checkedAt).toISOString() !== raw.checkedAt) throw fail('EVIDENCE_INVALID', 500);
  if (!zoneOK(raw.timeZone)) throw fail('EVIDENCE_INVALID', 500);
  const windows = raw.windows;
  if (!Array.isArray(windows) || windows.length > EVIDENCE_LIMITS.maxWindows || windows.some(w => !only(w, ['date', 'start', 'end']) || !isDate(w.date) || !int(w.start, 0, 1439) || !int(w.end, w.start + 1, 1440))) throw fail('EVIDENCE_INVALID', 500);
  const verifiedDates = raw.verifiedDates ?? [];
  if (!Array.isArray(verifiedDates) || verifiedDates.some(d => !isDate(d))) throw fail('EVIDENCE_INVALID', 500);
  const dayKinds = raw.dayKinds ?? {};
  if (!object(dayKinds) || Object.entries(dayKinds).some(([d, k]) => !isDate(d) || !SPECIAL.includes(k))) throw fail('EVIDENCE_INVALID', 500);
  return {...raw, windows: windows.map(w => ({...w})), verifiedDates: [...verifiedDates], dayKinds: {...dayKinds}};
}

// What a traveler-facing read returns: no source reference, version or internal day flags.
export const publicEvidence = e => e && {sourceKind: e.sourceKind, checkedAt: e.checkedAt, timeZone: e.timeZone, windows: e.windows.map(w => ({...w}))};

// Which visit dates still need a check before a time is suggested. Empty array: the evidence is fresh.
export function datesNeedingCheck(evidence, dates, now) {
  const checked = Date.parse(evidence.checkedAt);
  if (now - checked > EVIDENCE_LIMITS.maxAgeDays * DAY || checked > now) return [...dates];
  const today = localDate(now, evidence.timeZone);
  return dates.filter(d => {
    const near = daysBetween(today, d) <= EVIDENCE_LIMITS.nearDays;
    const special = evidence.dayKinds[d] !== 'regular';
    return (near || special) && !evidence.verifiedDates.includes(d);
  });
}

export function initializeWishlistEvidence(db, owned) {
  const table = owned ? 'owned_wishlist_evidence' : 'trip_wishlist_evidence';
  db.exec(`CREATE TABLE IF NOT EXISTS ${table}(
 owner_id TEXT NOT NULL,trip_id TEXT NOT NULL,item_id TEXT NOT NULL,body TEXT NOT NULL,
 PRIMARY KEY(owner_id,trip_id,item_id));`);
}

export function wishlistEvidenceAccess(db, ownerId, {owned}) {
  const table = owned ? 'owned_wishlist_evidence' : 'trip_wishlist_evidence';
  const select = db.prepare(`SELECT body FROM ${table} WHERE owner_id=? AND trip_id=? AND item_id=?`);
  const upsert = db.prepare(`INSERT INTO ${table}(owner_id,trip_id,item_id,body) VALUES(?,?,?,?) ON CONFLICT(owner_id,trip_id,item_id) DO UPDATE SET body=excluded.body`);
  const remove = db.prepare(`DELETE FROM ${table} WHERE owner_id=? AND trip_id=? AND item_id=?`);
  return {
    read(tripId, itemId) {
      const row = select.get(ownerId, tripId, itemId);
      return row ? validateEvidence(JSON.parse(row.body)) : null;
    },
    // Called only by trusted server code (research binding or a refresh), never with request data.
    write(tripId, itemId, evidence) {
      const value = validateEvidence(evidence);
      upsert.run(ownerId, tripId, itemId, JSON.stringify(value));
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

// Resolves a wishlist item to a placement candidate with server-held windows. refresh(item, dates,
// {locationConsent, previous}) is an injected trusted checker (the model's research in production, a fixture in
// tests); it returns new internal evidence or throws. An unknown-outcome refresh is not retried here.
export async function wishlistCandidate({trip, wishlist, evidence, input, now, tripLocationConsent, refresh}) {
  const req = validateWishlistPlacement(input);
  const item = wishlist.items.find(i => i.id === req.wishlistItemId);
  if (!item) throw fail('NOT_FOUND', 404);
  if (req.wishlistRevision !== wishlist.revision || req.baseRevision !== trip.revision) throw fail('STALE_REVISION', 409);
  const dates = trip.days.map(d => d.date);
  const stored = evidence.read(trip.id, item.id);
  const due = stored ? datesNeedingCheck(stored, dates, now) : dates;
  let current = stored, status = 'fresh';
  if (due.length) {
    if (item.source === 'manual' && !tripLocationConsent && !req.locationConsent) {
      return {item, status: 'consent_required', candidate: null};
    }
    try {
      // Check every trip date at once: the new checkedAt then holds for all of them.
      current = evidence.write(trip.id, item.id, await refresh(item, dates, {locationConsent: req.locationConsent, previous: stored}));
      status = 'refreshed';
    } catch {
      return {item, status: 'refresh_failed', candidate: null};
    }
  }
  const windows = current.windows.filter(w => dates.includes(w.date));
  const candidate = {candidateId: item.candidateId, title: item.title, place: item.place, duration: item.duration ?? 60, openingWindows: windows};
  return {item, status, candidate, evidence: current};
}
