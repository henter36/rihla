// Preview of «أضف موعدًا ثابتًا» on a saved trip (#309) on the current contract
// (booking-preview/accept, #307). Mirrors the server's shape and main rules; it is not the server.
const {relink} = require('./preview-edits.cjs');
const {createChangePreview, fail, proposal} = require('./preview-change.cjs');
const isStop = i => i.kind === 'activity' || i.kind === 'booking';
const same = (a, s) => a.title === s.title && a.place === s.place && a.start === s.start && a.duration === s.duration;
const overlaps = (a, s) => a.start < s.start + s.duration && s.start < a.start + a.duration;

function linkChoice(exact) {
  return {status: 'booking_link_selection', canAccept: false, saved: false, note: 'معاينة: اختر النشاط المطابق.',
    candidates: exact.map(a => ({activityId: a.activityId, title: a.title, place: a.place, start: a.start, duration: a.duration, confidence: 1, selectable: true, reason: 'exact_match'}))};
}
function observation(body, service, activityId, linked) {
  return {bookingKey: JSON.stringify([body.provider.toLowerCase(), body.reference, body.serviceRef]), serviceType: body.serviceType, status: 'confirmed', service, activityId,
    sourceRef: body.sourceRef, signature: 'preview', recordedAt: new Date().toISOString(), evidence: 'user_reported', linkedActivity: linked};
}
// The accepted appointment: a fixed, protected booking item, and its booking in model.bookings.
function record(model, p) {
  const day = model.days.find(d => d.id === p.service.dayId);
  const shape = day.items.find(isStop) ?? model.days.flatMap(d => d.items).find(isStop);
  const bookingId = `booking:preview-${p.body.provider}-${p.body.reference}`, serviceId = `service:${p.activityId}`;
  day.items = day.items.filter(i => !(p.linked && i.activityId === p.activityId));
  day.items.push({...structuredClone(shape), id: `item:${p.activityId}`, kind: 'booking', activityId: p.activityId, title: p.service.title, place: p.service.place, start: p.service.start,
    duration: p.service.duration, earliest: p.service.start, latest: p.service.start, fixed: true, protected: true, completed: false, bookingId, serviceId,
    status: 'imported_confirmation', provenance: null, sourceIds: [], sourceRefs: [], bookingState: 'confirmed'});
  relink(day);
  model.bookings = [...(model.bookings ?? []), {id: bookingId, provider: p.body.provider.toLowerCase(), reference: p.body.reference, status: 'imported_confirmation',
    services: [{id: serviceId, activityId: p.activityId, dayId: day.id, evidence: 'user_reported', status: 'imported_confirmation', sourceIds: []}], sourceIds: []}];
  return model;
}

function createFixedPreview(getModel, setModel) {
  let seq = 0;
  function preview(body, model) {
    if (body?.baseRevision !== model.revision) throw fail(409, 'BOOKING_REVISION_CONFLICT');
    if (body.status !== 'confirmed') throw fail(404, 'غير مدعوم في المعاينة');
    const day = model.days.find(d => d.id === body.dayId);
    if (!day) throw fail(404, 'BOOKING_DAY_NOT_FOUND');
    const service = {dayId: day.id, title: body.title, place: body.place, start: body.start, duration: body.duration};
    const stops = day.items.filter(isStop);
    const exact = stops.filter(a => a.kind === 'activity' && same(a, service));
    if (exact.length && !body.linkActivityId) return {result: linkChoice(exact)};
    const linked = body.linkActivityId ? exact.find(a => a.activityId === body.linkActivityId) : null;
    if (body.linkActivityId && !linked) throw fail(409, 'BOOKING_LINK_MISMATCH');
    const issues = stops.filter(a => a !== linked && overlaps(a, service)).map(a => ({day: day.id, code: 'OVERLAP', blocking: true, activityId: a.activityId}));
    const activityId = linked?.activityId ?? `booking-service:preview-${++seq}`, canAccept = issues.length === 0;
    const result = {status: canAccept ? 'booking_change_preview' : 'booking_change_conflict', kind: linked ? 'link' : 'add', before: null, after: {...service, activityId},
      observation: observation(body, service, activityId, !!linked), affectedDays: [day.id], issues, canAccept, saved: false, routeReviewRequired: true, providerMutation: false,
      proposal: proposal(model), note: 'معاينة: موعد أبلغ به المسافر. لا تعديل لدى أي جهة.'};
    return canAccept ? {result, keep: {body, service, activityId, linked: !!linked}} : {result};
  }
  return createChangePreview({path: 'booking', tag: 'a000', staleCode: 'BOOKING_PREVIEW_STALE', recorded: 'booking_change_recorded', getModel, setModel, preview, apply: record});
}
module.exports = {createFixedPreview};
