// Preview-only mirror of #605 (contract #682): find a time for a wishlist item by its id, and approve
// it with a requestId receipt that saves the schedule and removes the wish together. Synthetic hours,
// labelled as such; the real server keeps cited evidence (server/wishlist-evidence.mjs).
const isStop = i => i.kind === 'activity' || i.kind === 'booking';
const fail = (status, code, message) => Object.assign(new Error(message), {status, code, body: {code}});

// Synthetic visit hours per wish, for every trip day. w-1 has hours already; others are checked
// when asked, after consent (the preview trip has no location consent of its own).
// w-2 sails at sunset, after the preview days end (18:30), so it shows the no-slot path.
const SAMPLE = {'w-1': {start: 600, end: 1020}, 'w-2': {start: 1110, end: 1200}};
const GENERIC = {start: 600, end: 1080};

function slots(day, window, duration) {
  const busy = day.items.filter(i => isStop(i)).map(b => ({start: b.start, end: b.start + b.duration})).sort((a, b) => a.start - b.start);
  const lo = Math.max(window.start, day.start), hi = Math.min(window.end, day.end);
  const starts = [lo, ...busy.map(b => b.end)].filter(s => s >= lo && s + duration <= hi);
  const free = s => busy.every(b => s + duration <= b.start || s >= b.end);
  return [...new Set(starts)].filter(s => free(s)).map(start => {
    const end = start + duration;
    const before = busy.findLast(b => b.end <= start);
    const after = busy.find(b => b.start >= end);
    return {start, end, restBefore: before ? start - before.end : null, restAfter: after ? after.start - end : null};
  });
}

function rankKey(o) {
  const known = [o.restBefore, o.restAfter].filter(x => x !== null);
  return known.length ? Math.min(...known) : -1;
}

function createWishlistPlacementPreview({getModel, setModel, getWishlist, setWishlist, apply}) {
  const checked = new Map(); // itemId -> windows
  for (const [id, w] of Object.entries(SAMPLE)) if (id === 'w-1') checked.set(id, w);
  const offered = new Map(); // optionId -> {option, item}
  const receipts = new Map(); // requestId -> {key, reply}
  let seq = 0;

  function options(body) {
    const model = getModel(), wishlist = getWishlist();
    const item = wishlist.items.find(i => i.id === body.wishlistItemId);
    if (!item) throw fail(404, 'NOT_FOUND', 'لم نجد هذه الرغبة');
    if (body.wishlistRevision !== wishlist.revision || body.baseRevision !== model.revision) throw fail(409, 'STALE_REVISION', 'نسخة قديمة');
    const base = {tripId: 'trip-ist', baseRevision: model.revision, wishlistRevision: wishlist.revision, wishlistItemId: item.id, fallback: {kind: 'wishlist', saved: false}};
    let evidenceStatus = 'fresh';
    if (!checked.has(item.id)) {
      if (body.locationConsent !== true) return {...base, options: [], legImpact: {}, evidenceStatus: 'consent_required', infeasible: {code: 'OPENING_WINDOWS_UNKNOWN', text: 'لم نتحقق من ساعات هذا المكان بعد.'}};
      checked.set(item.id, SAMPLE[item.id] ?? GENERIC);
      evidenceStatus = 'refreshed';
    }
    const window = checked.get(item.id), duration = item.duration ?? 60;
    const all = model.days.flatMap(day => slots(day, window, duration).map(s => ({...s, dayId: day.id})));
    const picked = all.sort((a, b) => rankKey(b) - rankKey(a)).slice(0, 3);
    const opts = picked.map((s, i) => ({
      optionId: `preview-wish-${item.id}-${s.dayId}-${s.start}`, rank: i + 1, dayId: s.dayId, start: s.start, end: s.end,
      impact: {moved: [], removed: [], walkDeltaKm: null, feasibilityDelta: null},
      reasons: [{code: 'WITHIN_VISIT_WINDOW', text: 'داخل ساعات الزيارة، دون تحريك أنشطتك'}, {code: 'preview_unverified', text: 'معاينة: ساعات اصطناعية، وأزمنة الانتقال غير محسوبة'}],
    }));
    const legImpact = Object.fromEntries(opts.map((o, i) => [o.optionId, {travelBeforeMinutes: null, travelAfterMinutes: null, restBeforeMinutes: picked[i].restBefore, restAfterMinutes: picked[i].restAfter}]));
    for (const o of opts) offered.set(o.optionId, {option: o, item});
    return {...base, options: opts, legImpact, evidenceStatus,
      infeasible: opts.length ? null : {code: 'NO_SLOT', text: 'لا وقت يتسع له داخل ساعات الزيارة دون تحريك أنشطتك.'}};
  }

  function propose(optionId, body, store) {
    const hit = offered.get(optionId);
    if (!hit || body?.baseRevision !== getModel().revision) return undefined;
    const {option, item} = hit;
    const change = {kind: 'add', activityId: `wish-preview-${++seq}`, from: null, to: {dayId: option.dayId, start: option.start, duration: option.end - option.start}, provenance: 'user_added'};
    const id = 'preview-wish-proposal-' + seq;
    store(id, {next: apply(getModel(), change, {title: item.title, place: item.place}), dayId: option.dayId, wishlistItemId: item.id});
    offered.clear();
    return {id, baseRevision: getModel().revision, issues: [], affected: [option.dayId], requiresRouteReview: true, impact: option.impact, wishlistItemId: item.id};
  }

  // route-approve with a receipt. Returns undefined when the body is the old {reviewId} shape.
  function approve(proposalId, body, proposal, savedReply) {
    if (!body || !('requestId' in body)) return undefined;
    const key = JSON.stringify([proposalId, body.reviewId, body.baseRevision, body.wishlistRevision]);
    const prior = receipts.get(body.requestId);
    if (prior) {
      if (prior.key !== key) throw fail(409, 'REQUEST_MISMATCH', 'رقم الطلب مستخدم لطلب آخر');
      return structuredClone(prior.reply);
    }
    const wishlist = getWishlist();
    if (!proposal) throw fail(409, 'STALE_REVISION', 'انتهت المعاينة');
    if (body.wishlistRevision !== wishlist.revision || body.baseRevision !== getModel().revision) throw fail(409, 'STALE_REVISION', 'نسخة قديمة');
    setModel(proposal.next);
    const next = {...wishlist, revision: wishlist.revision + 1, items: wishlist.items.filter(i => i.id !== proposal.wishlistItemId)};
    setWishlist(next);
    checked.delete(proposal.wishlistItemId);
    const reply = {...savedReply, trip: {...savedReply.trip, id: 'trip-ist', revision: proposal.next.revision}, requestId: body.requestId, wishlistRevision: next.revision, removedWishlistItemId: proposal.wishlistItemId,
      note: 'حُفظ الموعد وأزيلت الرغبة في عملية واحدة.'};
    receipts.set(body.requestId, {key, reply});
    return structuredClone(reply);
  }

  return {options, propose, approve};
}

module.exports = {createWishlistPlacementPreview, slots};
