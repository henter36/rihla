// Preview of «أضف موعدًا ثابتًا» on a saved trip (#309) on the current contract
// (booking-preview/accept, #307). Mirrors the server's shape and main rules; it is not the server.
const {relink} = require('./preview-edits.cjs');
const clone = o => JSON.parse(JSON.stringify(o));
const fail = (status, code) => Object.assign(new Error(code), {status, code});
const isStop = i => i.kind === 'activity' || i.kind === 'booking';
const PREVIEW = /^\/trips\/([^/]+)\/booking-preview$/;
const ACCEPT = /^\/trips\/([^/]+)\/booking-accept$/;
const same = (a, s) => a.title === s.title && a.place === s.place && a.start === s.start && a.duration === s.duration;
const overlaps = (a, s) => a.start < s.start + s.duration && s.start < a.start + a.duration;

function createFixedPreview(getModel, setModel) {
  const pending = new Map();
  let seq = 0;
  function preview(body) {
    const model = getModel();
    if (body?.baseRevision !== model.revision) throw fail(409, 'BOOKING_REVISION_CONFLICT');
    if (body.status !== 'confirmed') throw fail(404, 'غير مدعوم في المعاينة');
    const day = model.days.find(d => d.id === body.dayId);
    if (!day) throw fail(404, 'BOOKING_DAY_NOT_FOUND');
    const service = {dayId: day.id, title: body.title, place: body.place, start: body.start, duration: body.duration};
    const stops = day.items.filter(isStop);
    const exact = stops.filter(a => same(a, service) && a.kind === 'activity');
    if (exact.length && !body.linkActivityId) {
      return {status: 'booking_link_selection', canAccept: false, saved: false, note: 'معاينة: اختر النشاط المطابق.',
        candidates: exact.map(a => ({activityId: a.activityId, title: a.title, place: a.place, start: a.start, duration: a.duration, confidence: 1, selectable: true, reason: 'exact_match'}))};
    }
    const linked = body.linkActivityId ? exact.find(a => a.activityId === body.linkActivityId) : null;
    if (body.linkActivityId && !linked) throw fail(409, 'BOOKING_LINK_MISMATCH');
    const issues = stops.filter(a => a !== linked && overlaps(a, service)).map(a => ({day: day.id, code: 'OVERLAP', blocking: true, activityId: a.activityId}));
    const activityId = linked?.activityId ?? `booking-service:preview-${++seq}`;
    const previewId = `00000000-0000-4000-a000-${String(seq).padStart(12, '0')}`;
    const canAccept = issues.length === 0;
    if (canAccept) pending.set(previewId, {revision: model.revision, body, service, activityId, linked: !!linked});
    return {status: canAccept ? 'booking_change_preview' : 'booking_change_conflict', kind: linked ? 'link' : 'add', before: null, after: {...service, activityId},
      observation: {bookingKey: JSON.stringify([body.provider.toLowerCase(), body.reference, body.serviceRef]), serviceType: body.serviceType, status: 'confirmed', service, activityId,
        sourceRef: body.sourceRef, signature: 'preview', recordedAt: new Date().toISOString(), evidence: 'user_reported', linkedActivity: !!linked},
      affectedDays: [day.id], issues, canAccept, saved: false, routeReviewRequired: true, providerMutation: false,
      proposal: {baseRevision: model.revision, next: {id: model.id, revision: model.revision, days: [], routes: []}},
      note: 'معاينة: موعد أبلغ به المسافر. لا تعديل لدى أي جهة.', ...(canAccept ? {previewId} : {})};
  }
  function accept(body) {
    const model = getModel(), p = pending.get(body?.previewId);
    if (!p || body.acceptChange !== true || body.baseRevision !== model.revision || p.revision !== model.revision) throw fail(409, 'BOOKING_PREVIEW_STALE');
    pending.clear();
    const next = clone(model), day = next.days.find(d => d.id === p.service.dayId);
    const shape = day.items.find(isStop) ?? next.days.flatMap(d => d.items).find(isStop);
    const bookingId = `booking:preview-${p.body.provider}-${p.body.reference}`;
    day.items = day.items.filter(i => !(p.linked && i.activityId === p.activityId));
    day.items.push({...clone(shape), id: `item:${p.activityId}`, kind: 'booking', activityId: p.activityId, title: p.service.title, place: p.service.place, start: p.service.start,
      duration: p.service.duration, earliest: p.service.start, latest: p.service.start, fixed: true, protected: true, completed: false, bookingId, serviceId: `service:${p.activityId}`,
      status: 'imported_confirmation', provenance: null, sourceIds: [], sourceRefs: [], bookingState: 'confirmed'});
    relink(day);
    next.bookings = [...(next.bookings ?? []), {id: bookingId, provider: p.body.provider.toLowerCase(), reference: p.body.reference, status: 'imported_confirmation',
      services: [{id: `service:${p.activityId}`, activityId: p.activityId, dayId: day.id, evidence: 'user_reported', status: 'imported_confirmation', sourceIds: []}], sourceIds: []}];
    next.revision += 1;
    setModel(next);
    return {status: 'booking_change_recorded', trip: {id: next.id, revision: next.revision, days: [], routes: []}, model: clone(next), routeReviewRequired: true, providerMutation: false};
  }
  return {
    post(path, body) {
      if (PREVIEW.test(path)) return preview(body);
      if (ACCEPT.test(path)) return accept(body);
      return undefined;
    },
  };
}
module.exports = {createFixedPreview};
