// #605: receipts for route-approve from a wishlist item. Keyed by owner, trip and requestId; the
// fingerprint binds the proposal, its review and both revisions. A matching replay returns the stored
// reply without running again; another fingerprint under the same requestId is a mismatch. Kept until
// the trip ends plus 30 days (owner decision, 18 Dec). Written only inside the schedule-save transaction.
const fail = (code, status) => Object.assign(new Error(code), {code, status});

export function initializeWishlistReceipts(db, owned) {
  const table = owned ? 'owned_wishlist_receipts' : 'trip_wishlist_receipts';
  db.exec(`CREATE TABLE IF NOT EXISTS ${table}(
 owner_id TEXT NOT NULL,trip_id TEXT NOT NULL,request_id TEXT NOT NULL,fingerprint TEXT NOT NULL,body TEXT NOT NULL,expires_at INTEGER NOT NULL,
 PRIMARY KEY(owner_id,trip_id,request_id));`);
}

export function wishlistReceiptAccess(db, ownerId, {owned}) {
  const table = owned ? 'owned_wishlist_receipts' : 'trip_wishlist_receipts';
  const select = db.prepare(`SELECT fingerprint,body,expires_at FROM ${table} WHERE owner_id=? AND trip_id=? AND request_id=?`);
  const insert = db.prepare(`INSERT INTO ${table}(owner_id,trip_id,request_id,fingerprint,body,expires_at) VALUES(?,?,?,?,?,?)`);
  const prune = db.prepare(`DELETE FROM ${table} WHERE owner_id=? AND expires_at<?`);
  return {
    find(tripId, requestId, now) {
      const row = select.get(ownerId, tripId, requestId);
      if (!row || row.expires_at < now) return null;
      return {fingerprint: row.fingerprint, body: JSON.parse(row.body)};
    },
    // Must run inside the caller's transaction; a duplicate key aborts it.
    insertInTransaction(tripId, requestId, fingerprint, body, expiresAt) {
      if (!Number.isSafeInteger(expiresAt)) throw fail('RECEIPT_INVALID', 500);
      insert.run(ownerId, tripId, requestId, fingerprint, JSON.stringify(body), expiresAt);
    },
    prune(now) { prune.run(ownerId, now); },
  };
}
