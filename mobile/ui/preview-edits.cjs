// Preview-only server stand-in for move/remove (#35) and route review (#16), built
// from the preview TripModel so the flow shows the sample trip's own places.
// Shapes follow the contract (PrivateEditResult, RouteReviewTemplate, RouteReview*,
// PlaceResults); the logic is intentionally simple and never used against a real server.
const clone = x => JSON.parse(JSON.stringify(x));
const fail = (status, code, message) => Object.assign(new Error(message), {status, code});
const isStop = i => i.kind === 'activity' || i.kind === 'booking';
const NOTE = 'تغيير مقترح فقط. أوقات التنقل والتوفر غير مؤكدة؛ يلزم مراجعة الانتقالات واعتماد صريح. لا حذف أو تعديل لموعد محمي.';

function findItem(model, activityId) {
  for (const d of model.days) {
    const item = d.items.find(i => isStop(i) && i.activityId === activityId);
    if (item) return {day: d, item};
  }
  return null;
}

// Transitions between consecutive stops, keeping the TripModel transition shape.
function relink(day) {
  const stops = day.items.filter(isStop).sort((a, b) => a.start - b.start);
  const points = [{id: '$start', place: day.startPlace, end: day.start}, ...stops.map(s => ({id: s.id, place: s.place, start: s.start, end: s.start + s.duration})), {id: '$end', place: day.endPlace, start: day.end}];
  const items = [];
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1], b = points[k];
    items.push({id: `transition:preview-${day.id}-${k}`, kind: 'transition', fromItemId: a.id, toItemId: b.id, from: a.place, to: b.place, mode: 'walk', modeUserSelected: false, earliestDeparture: a.end, arrivalDeadline: Math.max(a.end, b.start), status: 'route_review_required', legacyRouteIds: [], sourceIds: [], verified: false, sourceRefs: [], verifiedAt: null, minutes: null, evidence: 'none'});
    if (k < points.length - 1) items.push(stops[k - 1]);
  }
  day.items = items;
}

// TripModel activity item for the traveler's own activity, shaped like the preview trip's items.
function ownItem(model, change, add) {
  const shape = model.days.flatMap(d => d.items).find(i => i.kind === 'activity');
  return {...clone(shape), id: `activity:${change.activityId}`, activityId: change.activityId, title: add.title, place: add.place,
    start: change.to.start, duration: change.to.duration, earliest: null, latest: null, fixed: false, protected: false, completed: false,
    bookingId: null, status: 'manual_visit', provenance: 'user_added', sourceIds: [], sourceRefs: [], bookingState: 'unknown'};
}

function apply(model, change, add) {
  if (change.kind === 'add') {
    const next = clone(model);
    const day = next.days.find(d => d.id === change.to.dayId);
    day.items.push(ownItem(model, change, add));
    relink(day);
    next.revision += 1;
    return next;
  }
  const next = clone(model);
  const found = findItem(next, change.activityId);
  found.day.items = found.day.items.filter(i => i !== found.item);
  if (change.kind === 'move') {
    const target = next.days.find(d => d.id === change.to.dayId);
    target.items.push({...found.item, start: change.to.start});
    if (target !== found.day) relink(target);
  }
  relink(found.day);
  next.revision += 1;
  return next;
}

function fitsIn(target, duration, busy) {
  return s => s >= target.start && s + duration <= target.end && busy.every(b => s + duration <= b.start || s >= b.start + b.duration);
}

function previewAdd(model, body) {
  const target = model.days.find(d => d.id === body.dayId);
  if (!target) throw fail(422, 'EDIT_DAY_NOT_FOUND', 'يوم غير موجود');
  const missing = [...(body.place ? [] : ['PLACE_REQUIRED']), ...(Number.isInteger(body.duration) ? [] : ['DURATION_REQUIRED'])];
  if (missing.length) return {needs: {status: 'edit_needs_input', missing, privateCandidate: {title: body.title, place: body.place ?? null, duration: body.duration ?? null, dayId: target.id, provenance: 'user_added'}, canApprove: false, routeRequests: 0, saved: false}};
  if (model.days.some(d => d.items.some(i => isStop(i) && i.title === body.title && i.place === body.place))) throw fail(409, 'EDIT_DUPLICATE_ACTIVITY', 'مكرر');
  const busy = target.items.filter(isStop);
  const fits = fitsIn(target, body.duration, busy);
  const free = [target.start, ...busy.map(b => b.start + b.duration)].sort((a, b) => a - b).filter(fits);
  const start = body.start ?? free[0];
  if (start === undefined || !fits(start)) return {conflict: {status: 'edit_conflict', canApprove: false, routeRequests: 0, saved: false, issues: [{day: target.id, code: 'EDIT_SLOT_CONFLICT', blocking: true, message: 'لا يتسع النشاط في الوقت المحدد دون المساس بموعد قائم'}], alternativeSlots: free.slice(0, 6).map(s => ({start: s, latestStart: s}))}};
  const activityId = `manual-preview-${Date.now()}`;
  return {change: {kind: 'add', activityId, from: null, to: {dayId: target.id, start, duration: body.duration}, provenance: 'user_added'}, affected: [target.id], add: {title: body.title, place: body.place}};
}

function preview(model, body) {
  if (body?.baseRevision !== model.revision) throw fail(409, 'EDIT_REVISION_CONFLICT', 'نسخة قديمة');
  if (body.kind === 'add') return previewAdd(model, body);
  const found = findItem(model, body.activityId);
  if (!found) throw fail(404, 'EDIT_ACTIVITY_NOT_FOUND', 'غير موجود');
  const {day, item} = found;
  if (item.fixed || item.protected || item.completed || item.kind === 'booking') throw fail(422, 'EDIT_PROTECTED_ACTIVITY', 'محمي');
  const from = {dayId: day.id, start: item.start};
  if (body.kind === 'remove') return {change: {kind: 'remove', activityId: item.activityId, from, to: null}, affected: [day.id]};
  const target = model.days.find(d => d.id === body.dayId);
  if (!target) throw fail(422, 'EDIT_DAY_NOT_FOUND', 'يوم غير موجود');
  const busy = target.items.filter(i => isStop(i) && i !== item);
  const fits = fitsIn(target, item.duration, busy);
  let start = body.start;
  if (start === undefined) {
    start = [target.start, ...busy.map(b => b.start + b.duration)].sort((a, b) => a - b).find(fits);
  }
  if (start === undefined || !fits(start)) {
    const free = [target.start, ...busy.map(b => b.start + b.duration)].filter(fits).slice(0, 6);
    return {conflict: {status: 'edit_conflict', canApprove: false, routeRequests: 0, saved: false, issues: [{day: target.id, code: 'EDIT_SLOT_CONFLICT', blocking: true, message: 'لا يتسع النشاط في الوقت المحدد دون المساس بموعد قائم'}], alternativeSlots: free.map(s => ({start: s, latestStart: s}))}};
  }
  return {change: {kind: 'move', activityId: item.activityId, from, to: {dayId: target.id, start, duration: item.duration}, provenance: 'existing_activity'}, affected: [...new Set([day.id, target.id])]};
}

// saved: {'dayId|stopId': {placeId, at}} from earlier approved reviews (#127); IDs only, keyed by stop, never by name.
// affected: like the server since #133, only the days the change touches are reviewed.
// Mirrors #178: the affected day's boundary stop inherits the saved overnight of an unaffected neighbor.
function requiredFor(next, d, stopId, saved, affected) {
  if (!affected) return {};
  const i = next.days.findIndex(x => x.id === d.id);
  const nb = stopId === '$start' ? next.days[i - 1] : next.days[i + 1];
  if (!nb || affected.includes(nb.id)) return {};
  const k = saved[`${nb.id}|${stopId === '$start' ? '$end' : '$start'}`];
  const same = stopId === '$start' ? nb.endPlace === d.startPlace : nb.startPlace === d.endPlace;
  return k?.placeId && same ? {requiredPlaceId: k.placeId, requiredSavedAt: k.at} : {};
}

function template(next, tripId, saved = {}, affected = null) {
  return {
    tripId, baseRevision: next.revision, fingerprint: `preview-${next.revision}`, canApprove: false,
    days: next.days.filter(d => !affected || affected.includes(d.id)).map(d => ({
      dayId: d.id, date: d.date, zone: d.zone,
      stops: [{id: '$start', label: d.startPlace}, ...d.items.filter(isStop).map(i => ({id: i.id, label: i.place})), {id: '$end', label: d.endPlace}].map(s => {
        const k = saved[`${d.id}|${s.id}`];
        return {...s, placeId: '', confirmed: false, savedPlaceId: k?.placeId ?? null, savedAt: k?.at ?? null, ...(s.id.startsWith('$') ? requiredFor(next, d, s.id, saved, affected) : {})};
      }),
      legs: d.items.filter(i => i.kind === 'transition').map(t => ({transitionId: t.id, from: t.fromItemId, to: t.toItemId, departure: t.earliestDeparture, deadline: t.arrivalDeadline, mode: 'walk'})),
    })),
  };
}

const previewId = label => 'preview-' + encodeURIComponent(label).replaceAll('%', '').slice(0, 60);

// A real trip reaches editing already approved, so its stops carry saved place IDs (#138/#163).
// The preview starts the same way: every existing stop is «مؤكد سابقًا»; only new stops ask.
function seedSaved(model, at = '2026-12-01T09:00:00.000Z') {
  const out = {};
  for (const d of model.days) {
    out[`${d.id}|$start`] = {placeId: previewId(d.startPlace), at};
    out[`${d.id}|$end`] = {placeId: previewId(d.endPlace), at};
    for (const i of d.items.filter(isStop)) out[`${d.id}|${i.id}`] = {placeId: previewId(i.place), at};
  }
  return out;
}

function places(query, now = new Date()) {
  const label = String(query?.query ?? '').split(' — ')[0].trim();
  return {status: 'place_candidates', source: 'Google Maps', retrievedAt: now.toISOString(), places: [{placeId: previewId(label), name: `${label} (مثال للمعاينة)`, address: 'عنوان تجريبي — ليس مكانًا حقيقيًا', mapUrl: null}], note: 'نتائج مرشحة؛ يلزم اختيار الموقع المطابق.'};
}

function review(selection, tpl) {
  if (selection?.fingerprint !== tpl.fingerprint) throw fail(422, 'ROUTE_SELECTION_MISMATCH', 'تغير');
  if (selection.days.some(d => d.stops.some(s => !s.confirmed || !s.placeId))) throw fail(400, 'ROUTE_PLACE_CONFIRMATION_REQUIRED', 'أكد المحطات');
  const legs = selection.days.flatMap(d => d.legs.map(l => {
    const minutes = l.mode === 'transit' ? 10 : 5;
    const arrival = Math.min(1440, l.departure + minutes);
    return {dayId: d.dayId, transitionId: l.transitionId, mode: l.mode, status: 'provider_estimate_reviewed', departure: l.departure, arrival, deadline: l.deadline, durationMinutes: minutes, bufferMinutes: 5};
  }));
  const late = legs.find(l => l.arrival + l.bufferMinutes > l.deadline && l.departure !== l.deadline);
  if (late) return {status: 'route_review_blocked', canApprove: false, requests: legs.length, legs, issues: [{dayId: late.dayId, transitionId: late.transitionId, code: 'ROUTE_ARRIVAL_CONFLICT'}]};
  return {status: 'route_review_ready', canApprove: true, reviewId: `preview-review-${tpl.baseRevision}`, expiresAt: new Date(Date.now() + 600000).toISOString(), requests: legs.length, legs, note: 'مراجعة تجريبية في المعاينة؛ لا طلبات للمزود.'};
}

// After route-approve: keep the IDs the traveler chose in the approved selection.
function remember(saved, selection) {
  const at = new Date().toISOString();
  const out = {...saved};
  for (const d of selection.days) for (const s of d.stops) if (s.confirmed && s.placeId) out[`${d.dayId}|${s.id}`] = {placeId: s.placeId, at};
  return out;
}

// «أين نضعه؟» in preview: free gaps that fit the candidate's own duration; nothing moves.
// Honest reasons: preview data has no verified opening hours.
function placementOptions(model, candidate) {
  const duration = Number.isInteger(candidate?.duration) && candidate.duration > 0 ? candidate.duration : 60;
  const options = [];
  for (const day of model.days) {
    const busy = day.items.filter(isStop);
    const fits = fitsIn(day, duration, busy);
    const start = [day.start, ...busy.map(b => b.start + b.duration)].sort((a, b) => a - b).find(fits);
    if (start !== undefined && options.length < 3) {
      options.push({optionId: `preview-opt-${day.id}-${start}`, rank: options.length + 1, dayId: day.id, start, end: start + duration,
        impact: {moved: [], removed: [], walkDeltaKm: null, feasibilityDelta: null},
        reasons: [{code: 'free_gap', text: `وقت فارغ يتسع ${duration} دقيقة دون تحريك شيء`}, {code: 'preview_unverified', text: 'معاينة: ساعات الفتح وأزمنة المشي غير متحقق منها'}]});
    }
  }
  return {tripId: 'trip-ist', baseRevision: model.revision, options, fallback: {kind: 'wishlist', saved: false},
    infeasible: options.length ? null : {code: 'NO_FREE_GAP', text: `لا وقت فارغ يتسع ${duration} دقيقة في أيام الرحلة`}};
}

// Preview «رحلة جديدة» (#34): a draft shaped like ItineraryDraft, built by cycling the sample days
// over the requested dates with fresh ids, at the traveler's base. Clearly sample content.
function generatedDraft(input, sample, now = new Date()) {
  const DAY = 86400000, n = Math.round((Date.parse(input.endDate) - Date.parse(input.startDate)) / DAY) + 1;
  const base = input.planning.basePlace, startLabel = sample.days[0].startPlace;
  const days = Array.from({length: n}, (_, i) => {
    const src = sample.days[i % sample.days.length], tag = `g${i + 1}`;
    const re = id => (id.startsWith('$') ? id : `${tag}:${id}`);
    const items = src.items.map(it => it.kind === 'transition'
      ? {...clone(it), id: re(it.id), fromItemId: re(it.fromItemId), toItemId: re(it.toItemId), from: it.from === startLabel ? base : it.from, to: it.to === startLabel ? base : it.to}
      : {...clone(it), id: re(it.id), activityId: `${it.activityId}-${tag}`, place: it.place === startLabel ? base : it.place, bookingId: null, serviceId: null, fixed: false, protected: false, completed: false, provenance: null});
    return {...clone(src), id: tag, date: new Date(Date.parse(input.startDate) + i * DAY).toISOString().slice(0, 10), zone: input.planning.zone, startPlace: base, endPlace: base, mode: input.planning.mode, items};
  });
  placeFixed(days, input.fixedAppointments ?? [], sample);
  const model = {...clone(sample), revision: 1, days, bookings: [], sources: [], candidates: [], legacyRoutes: []};
  return wrapDraft(model, input, now);
}
// The traveler's fixed appointments (#309) stand as given; sample stops that overlap them make way.
function placeFixed(days, fixed, sample) {
  const shape = sample.days.flatMap(d => d.items).find(i => i.kind === 'activity');
  fixed.forEach((a, k) => {
    const day = days.find(d => d.date === a.date);
    if (!day) return;
    const end = a.start + a.duration;
    day.items = day.items.filter(i => !isStop(i) || i.start + i.duration <= a.start || end <= i.start);
    day.items.push({...clone(shape), id: `${day.id}:fixed-${k}`, activityId: `fixed-${k}`, title: a.title, place: a.place, start: a.start, duration: a.duration,
      earliest: a.start, latest: a.start, fixed: true, protected: true, completed: false, bookingId: null, serviceId: null, status: 'manual_visit', provenance: 'user_added', sourceIds: [], sourceRefs: [], bookingState: 'unknown'});
    relink(day);
  });
}

// ItineraryDraft around a preview model; the trip mirrors the model so edits stay consistent.
function wrapDraft(model, input, now = new Date()) {
  const days = model.days;
  const trip = {id: model.id, revision: model.revision, destination: input.destination, routes: [], days: days.map(d => ({id: d.id, date: d.date, zone: d.zone, startPlace: d.startPlace, endPlace: d.endPlace, start: d.start, end: d.end, mode: d.mode,
    activities: d.items.filter(isStop).map(it => ({id: it.activityId, title: it.title, place: it.place, start: it.start, duration: it.duration, ...(Number.isInteger(it.earliest) ? {earliest: it.earliest, latest: it.latest} : {}), fixed: !!it.fixed}))}))};
  const count = d => d.items.filter(isStop).length;
  const n = days.length;
  return {
    status: 'itinerary_draft', requestId: input.requestId, expiresAt: new Date(now.getTime() + 30 * 60000).toISOString(), trip, model,
    daySummaries: days.map(d => ({dayId: d.id, date: d.date, activityCount: count(d), empty: count(d) === 0, timeline: []})),
    issues: [], withheld: [],
    geography: {knownActivityCount: 0, totalActivityCount: days.reduce((a, d) => a + count(d), 0), knownPairCount: 0, knownActivityChainMeters: null, includesBaseOrActualRoute: false, kind: 'published_points_straight_line_hint'},
    coverage: {totalDays: n, daysWithActivities: days.filter(d => count(d) > 0).length, scheduledActivities: days.reduce((a, d) => a + count(d), 0)},
    cost: {admission: null, transport: null, total: null, currency: null, status: 'unknown_requires_current_evidence'},
    routeReviewAvailable: true, canApprove: false, bookingExecuted: false,
    note: 'معاينة: أنشطة إسطنبول التجريبية مكررة على تواريخك؛ التوليد الحقيقي يبحث لوجهتك.',
    researchBudget: {providerRequests: 0, toolCalls: 0, outputTokens: 0, sourceRequests: 0, notFinancialCap: true},
  };
}

// Draft edits in preview (#34): replacement/completion options from a small sample pool, remove,
// then edit-accept. Shapes follow ItineraryEditResult; the content is sample data.
const POOL = [['متحف الآثار', 'متحف إسطنبول للآثار'], ['قصر توبكابي', 'قصر توبكابي'], ['المسجد الأزرق', 'السلطان أحمد'], ['برج غلطة', 'غلطة'], ['سوق التوابل', 'إمينونو']];
const EDIT_NOTE = 'معاينة: بدائل من قائمة تجريبية؛ الأوقات والتوفر غير مؤكدة.';
// Preview of the whole-day route check (#279): one fits, one does not, one unchecked.
const ROUTE_CHECKS = [
  {status: 'day_route_estimate_fits', reason: null, routeDeltaMinutes: 6, dayTravelDeltaMinutes: 8},
  {status: 'day_route_conflict', reason: 'DAY_ROUTE_ARRIVAL_CONFLICT', routeDeltaMinutes: 25, dayTravelDeltaMinutes: null},
  {status: 'conditional', reason: 'ROUTE_ESTIMATE_UNAVAILABLE', routeDeltaMinutes: null, dayTravelDeltaMinutes: null},
];
function poolFor(model, start, duration) {
  const used = new Set(model.days.flatMap(d => d.items.filter(isStop).map(i => i.title)));
  return POOL.filter(([name]) => !used.has(name)).slice(0, 3).map(([name, place], k) => ({kind: 'insert', fromDayId: null, fromDate: null, candidateId: `pool-${k}-${name.length}`, name, place,
    start, duration, earliest: start, latest: start, shiftMinutes: 0, preferenceScore: 0.8 - k * 0.1, neighborStraightLineMeters: null, sourceUrls: []}));
}
function freeStart(day, duration) {
  const busy = day.items.filter(isStop);
  return [day.start, ...busy.map(b => b.start + b.duration + 30)].sort((a, b) => a - b).find(fitsIn(day, duration, busy));
}
function insert(model, dayId, c) {
  const next = apply(model, {kind: 'add', activityId: c.candidateId + '-' + dayId, to: {dayId, start: c.start, duration: c.duration}}, {title: c.name, place: c.place});
  const item = findItem(next, c.candidateId + '-' + dayId).item;
  Object.assign(item, {provenance: null, status: 'candidate'});
  return next;
}
function draftEdit(draft, body) {
  const model = draft.model, base = {baseRevision: draft.trip.revision, canApprove: false, saved: false};
  if (body?.baseRevision !== draft.trip.revision) throw fail(409, 'GENERATION_EDIT_STALE', 'تغيّرت المسودة');
  if (body.kind === 'remove') {
    const r = preview(model, {kind: 'remove', baseRevision: model.revision, activityId: body.activityId});
    const next = apply(model, r.change);
    return {result: {status: 'edit_preview', proposal: {baseRevision: base.baseRevision, next: wrapDraft(next, {destination: draft.trip.destination}).trip, affected: r.affected}, model: next, changes: [r.change], affectedDays: r.affected, issues: [], routeRequests: 0, canApprove: false, saved: false, routeReviewRequired: true, note: EDIT_NOTE}, next};
  }
  if (body.kind === 'replacement-options' || body.kind === 'replace') {
    const found = findItem(model, body.activityId);
    if (!found) throw fail(404, 'EDIT_ACTIVITY_NOT_FOUND', 'غير موجود');
    const {day, item} = found, replaced = {activityId: item.activityId, title: item.title, start: item.start, duration: item.duration};
    const options = poolFor(model, item.start, item.duration);
    if (body.kind === 'replacement-options') return {result: {status: 'replacement_options', ...base, dayId: day.id, replaced, options: options.map((o, k) => ({...o, routeCheck: ROUTE_CHECKS[k]})), routeRequests: 4, note: EDIT_NOTE}};
    const c = options.find(o => o.candidateId === body.candidateId);
    if (!c) throw fail(409, 'EDIT_REPLACEMENT_UNAVAILABLE', 'البديل لم يعد متاحًا');
    const next = insert(apply(model, preview(model, {kind: 'remove', baseRevision: model.revision, activityId: item.activityId}).change), day.id, c);
    return {result: {status: 'replacement_preview', ...base, proposal: {baseRevision: base.baseRevision, next: wrapDraft(next, {destination: draft.trip.destination}).trip, affected: [day.id]}, replaced, candidate: c, affectedDays: [day.id], routeReviewRequired: true, note: EDIT_NOTE}, next};
  }
  if (body.kind === 'completion-options' || body.kind === 'complete-day') {
    const day = model.days.find(d => d.id === body.dayId);
    if (!day) throw fail(404, 'EDIT_DAY_NOT_FOUND', 'يوم غير موجود');
    const start = freeStart(day, 90);
    const options = start === undefined ? [] : poolFor(model, start, 90);
    if (body.kind === 'completion-options') return {result: {status: 'completion_options', ...base, dayId: day.id, replaced: null, options, routeRequests: 0, note: options.length ? EDIT_NOTE : 'لا وقت فارغ يتسع نشاطًا آخر في هذا اليوم.'}};
    const c = options.find(o => o.candidateId === body.candidateId);
    if (!c) throw fail(409, 'EDIT_COMPLETION_UNAVAILABLE', 'الاقتراح لم يعد متاحًا');
    const next = insert(model, day.id, c);
    return {result: {status: 'completion_preview', ...base, proposal: {baseRevision: base.baseRevision, next: wrapDraft(next, {destination: draft.trip.destination}).trip, affected: [day.id]}, candidate: c, affectedDays: [day.id], routeReviewRequired: true, note: EDIT_NOTE}, next};
  }
  throw fail(400, 'EDIT_INPUT_INVALID', 'تعديل غير صالح');
}

module.exports = {preview, apply, template, places, review, remember, placementOptions, NOTE, seedSaved, generatedDraft, wrapDraft, draftEdit, relink};
