// Preview of booking-preview/accept (#307) on the preview trip: a fixed appointment added on a saved
// trip (#309), and a change or cancellation of a recorded booking (#310). Mirrors the server's
// shape and main rules; it is not the server. Nothing is sent to any provider.
const {relink} = require('./preview-edits.cjs');
const {createChangePreview, fail, proposal} = require('./preview-change.cjs');
const isStop = i => i.kind === 'activity' || i.kind === 'booking';
const same = (a, s) => a.title === s.title && a.place === s.place && a.start === s.start && a.duration === s.duration;
const overlaps = (a, s) => a.start < s.start + s.duration && s.start < a.start + a.duration;
const lower = s => String(s).trim().toLowerCase();

function linkChoice(exact) {
  return {status: 'booking_link_selection', canAccept: false, saved: false, note: 'معاينة: اختر النشاط المطابق.',
    candidates: exact.map(a => ({activityId: a.activityId, title: a.title, place: a.place, start: a.start, duration: a.duration, confidence: 1, selectable: true, reason: 'exact_match'}))};
}
function observation(body, service, activityId, linked) {
  return {bookingKey: JSON.stringify([lower(body.provider), body.reference, body.serviceRef]), serviceType: body.serviceType, status: body.status, service, activityId,
    sourceRef: body.sourceRef, signature: 'preview', recordedAt: new Date().toISOString(), evidence: 'user_reported', linkedActivity: linked};
}
// The recorded service this report is about (same provider, reference and service), if any.
function existingService(model, body) {
  const booking = (model.bookings ?? []).find(b => lower(b.provider) === lower(body.provider) && b.reference === body.reference);
  const service = booking?.services.find(s => s.serviceRef === body.serviceRef && s.status !== 'cancelled_reported');
  if (!service) return null;
  const day = model.days.find(d => d.items.some(i => i.activityId === service.activityId));
  return day ? {booking, service, day, item: day.items.find(i => i.activityId === service.activityId)} : null;
}
const windowOf = (dayId, i) => ({dayId, title: i.title, place: i.place, start: i.start, duration: i.duration, activityId: i.activityId});

function bookingItem(model, dayId, p, bookingId, serviceId) {
  const day = model.days.find(d => d.id === dayId);
  const shape = day.items.find(isStop) ?? model.days.flatMap(d => d.items).find(isStop);
  day.items.push({...structuredClone(shape), id: `item:${p.activityId}`, kind: 'booking', activityId: p.activityId, title: p.service.title, place: p.service.place, start: p.service.start,
    duration: p.service.duration, earliest: p.service.start, latest: p.service.start, fixed: true, protected: true, completed: false, bookingId, serviceId,
    status: 'imported_confirmation', provenance: null, sourceIds: [], sourceRefs: [], bookingState: 'confirmed'});
  relink(day);
}
// The accepted report applied to the preview trip.
function record(model, p) {
  if (p.existing) {
    const {booking, service} = p.existing;
    const b = model.bookings.find(x => x.id === booking.id), s = b.services.find(x => x.id === service.id);
    for (const d of model.days) {
      if (!d.items.some(i => i.activityId === service.activityId)) continue;
      d.items = d.items.filter(i => i.activityId !== service.activityId);
      relink(d);
    }
    if (p.body.status === 'cancelled') {
      s.status = 'cancelled_reported';
      s.dayId = null;
      if (b.services.every(x => x.status === 'cancelled_reported')) b.status = 'cancelled_reported';
      return model;
    }
    s.dayId = p.service.dayId;
    bookingItem(model, p.service.dayId, p, b.id, s.id);
    return model;
  }
  const bookingId = `booking:preview-${p.body.provider}-${p.body.reference}`, serviceId = `service:${p.activityId}`;
  model.days.forEach(d => { if (p.linked && d.items.some(i => i.activityId === p.activityId)) d.items = d.items.filter(i => i.activityId !== p.activityId); });
  bookingItem(model, p.service.dayId, p, bookingId, serviceId);
  model.bookings = [...(model.bookings ?? []), {id: bookingId, provider: lower(p.body.provider), reference: p.body.reference, status: 'imported_confirmation',
    services: [{id: serviceId, activityId: p.activityId, dayId: p.service.dayId, evidence: 'user_reported', status: 'imported_confirmation', sourceIds: [],
      serviceRef: p.body.serviceRef, serviceType: p.body.serviceType, sourceRef: p.body.sourceRef}], sourceIds: []}];
  return model;
}

function result(model, body, {kind, before, after, activityId, issues, linked, dayIds}) {
  const canAccept = issues.length === 0;
  return {status: canAccept ? 'booking_change_preview' : 'booking_change_conflict', kind, before, after, observation: observation(body, after && {dayId: after.dayId, title: after.title, place: after.place, start: after.start, duration: after.duration}, activityId, linked),
    affectedDays: dayIds, issues, canAccept, saved: false, routeReviewRequired: true, providerMutation: false, proposal: proposal(model),
    note: 'معاينة: تغيير أبلغ به المسافر. لا تعديل لدى أي جهة.'};
}

function kindOf(existing, linked) {
  if (existing) return 'update';
  return linked ? 'link' : 'add';
}

function createFixedPreview(getModel, setModel) {
  let seq = 0;
  function preview(body, model) {
    if (body?.baseRevision !== model.revision) throw fail(409, 'BOOKING_REVISION_CONFLICT');
    const existing = existingService(model, body);
    if (body.status === 'cancelled') {
      if (!existing) throw fail(404, 'BOOKING_SERVICE_NOT_FOUND');
      return {result: result(model, body, {kind: 'cancel', before: windowOf(existing.day.id, existing.item), after: null, activityId: existing.service.activityId, issues: [], linked: false, dayIds: [existing.day.id]}),
        keep: {body, existing, activityId: existing.service.activityId}};
    }
    const day = model.days.find(d => d.id === body.dayId);
    if (!day) throw fail(404, 'BOOKING_DAY_NOT_FOUND');
    const service = {dayId: day.id, title: body.title, place: body.place, start: body.start, duration: body.duration};
    const stops = day.items.filter(i => isStop(i) && i.activityId !== existing?.service.activityId);
    const exact = existing ? [] : stops.filter(a => a.kind === 'activity' && same(a, service));
    if (exact.length && !body.linkActivityId) return {result: linkChoice(exact)};
    const linked = body.linkActivityId ? exact.find(a => a.activityId === body.linkActivityId) : null;
    if (body.linkActivityId && !linked) throw fail(409, 'BOOKING_LINK_MISMATCH');
    const issues = stops.filter(a => a !== linked && overlaps(a, service)).map(a => ({day: day.id, code: 'OVERLAP', blocking: true, activityId: a.activityId}));
    const activityId = existing?.service.activityId ?? linked?.activityId ?? `booking-service:preview-${++seq}`;
    const kind = kindOf(existing, linked);
    const r = result(model, body, {kind, before: existing ? windowOf(existing.day.id, existing.item) : null, after: {...service, activityId}, activityId, issues, linked: !!linked,
      dayIds: [...new Set([existing?.day.id, day.id].filter(Boolean))]});
    return r.canAccept ? {result: r, keep: {body, service, activityId, linked: !!linked, existing}} : {result: r};
  }
  return createChangePreview({path: 'booking', tag: 'a000', staleCode: 'BOOKING_PREVIEW_STALE', recorded: 'booking_change_recorded', getModel, setModel, preview, apply: record});
}
module.exports = {createFixedPreview};
