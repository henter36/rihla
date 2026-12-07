// Preview of «المبيت» (#308) on the current contract (lodging-preview/accept, #307).
// Mirrors the server's shape and its main rules; it is not the server. Nothing is booked.
const clone = o => JSON.parse(JSON.stringify(o));
const fail = (status, code) => Object.assign(new Error(code), {status, code});
const DAY = 86400000;
const PREVIEW = /^\/trips\/([^/]+)\/lodging-preview$/;
const ACCEPT = /^\/trips\/([^/]+)\/lodging-accept$/;

function normalize(days, body) {
  const stays = body?.stays;
  if (!Array.isArray(stays) || !stays.length || stays.length > days.length - 1) throw fail(400, 'LODGING_NIGHTS_INVALID');
  let at = 0;
  const out = [];
  for (const s of stays) {
    const a = days.findIndex(d => d.date === s.checkInDate), b = days.findIndex(d => d.date === s.checkOutDate);
    if (!s.name?.trim() || !s.place?.trim()) throw fail(400, 'LODGING_STAY_INVALID');
    if (a !== at || b <= a) throw fail(400, 'LODGING_NIGHTS_INVALID');
    const prev = out.at(-1);
    if (prev && prev.checkOutMinute != null && s.checkInMinute != null && prev.checkOutMinute + 15 > s.checkInMinute) throw fail(400, 'LODGING_CHECKOUT_AFTER_CHECKIN');
    out.push({id: s.id, name: s.name.trim(), place: s.place.trim(), checkInDate: s.checkInDate, checkOutDate: s.checkOutDate, checkInMinute: s.checkInMinute ?? null, checkOutMinute: s.checkOutMinute ?? null});
    at = b;
  }
  if (at !== days.length - 1) throw fail(400, 'LODGING_NIGHTS_INVALID');
  return out;
}
function apply(model, stays) {
  const days = model.days.map(d => ({...d}));
  for (const s of stays) {
    const a = days.findIndex(d => d.date === s.checkInDate), b = days.findIndex(d => d.date === s.checkOutDate);
    for (let i = a; i < b; i++) {days[i].endPlace = s.place; days[i + 1].startPlace = s.place;}
  }
  return days;
}
function slots(stays, date) {
  return stays.flatMap(s => [[s.checkInDate, s.checkInMinute, 'تسجيل دخول مخطط — '], [s.checkOutDate, s.checkOutMinute, 'تسجيل خروج مخطط — ']]
    .filter(([d, m]) => d === date && m !== null).map(([, start, prefix]) => ({title: prefix + s.name, start, duration: 15})));
}

function createLodgingPreview(getModel, setModel) {
  const pending = new Map();
  let seq = 0;
  function preview(body) {
    const model = getModel();
    if (body?.baseRevision !== model.revision) throw fail(409, 'LODGING_REVISION_CONFLICT');
    const stays = normalize(model.days, body);
    if (JSON.stringify(model.lodgingPlan?.stays ?? null) === JSON.stringify(stays)) return {status: 'lodging_unchanged', canAccept: false, saved: false};
    const after = apply(model, stays), before = model.lodgingPlan?.stays ?? [];
    const days = model.days.map((d, i) => ({dayId: d.id, date: d.date, beforeStart: d.startPlace, beforeEnd: d.endPlace, afterStart: after[i].startPlace, afterEnd: after[i].endPlace, slots: slots(stays, d.date)}));
    const affected = days.filter(d => d.beforeStart !== d.afterStart || d.beforeEnd !== d.afterEnd || JSON.stringify(d.slots) !== JSON.stringify(slots(before, d.date))).map(d => d.dayId);
    const previewId = `00000000-0000-4000-9000-${String(++seq).padStart(12, '0')}`;
    pending.set(previewId, {revision: model.revision, stays});
    return {status: 'lodging_plan_preview', canAccept: true, saved: false, providerMutation: false, routeReviewRequired: true, affectedDays: affected, issues: [],
      stays: stays.map(s => ({...s, nights: (Date.parse(s.checkOutDate) - Date.parse(s.checkInDate)) / DAY})), days,
      proposal: {baseRevision: model.revision, next: {id: model.id, revision: model.revision, days: [], routes: []}},
      note: 'معاينة: خطة مبيت أدخلها المسافر؛ ليست تأكيد حجز.', previewId};
  }
  function accept(body) {
    const model = getModel(), p = pending.get(body?.previewId);
    if (!p || body.acceptChange !== true || body.baseRevision !== model.revision || p.revision !== model.revision) throw fail(409, 'LODGING_PREVIEW_STALE');
    pending.clear();
    const next = {...clone(model), days: apply(model, p.stays), lodgingPlan: {status: 'user_planned', stays: p.stays}, revision: model.revision + 1};
    setModel(next);
    return {status: 'lodging_plan_recorded', trip: {id: next.id, revision: next.revision, days: [], routes: []}, model: clone(next), routeReviewRequired: true, providerMutation: false};
  }
  return {
    post(path, body) {
      if (PREVIEW.test(path)) return preview(body);
      if (ACCEPT.test(path)) return accept(body);
      return undefined;
    },
  };
}
module.exports = {createLodgingPreview};
