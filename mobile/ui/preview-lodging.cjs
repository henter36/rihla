// Preview of «المبيت» (#308) on the current contract (lodging-preview/accept, #307).
// Mirrors the server's shape and its main rules; it is not the server. Nothing is booked.
const {createChangePreview, fail, proposal} = require('./preview-change.cjs');
const DAY = 86400000;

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
  // Departure day ends at the last stay (owner, 2026-12-08, #383), as server/lodging-plan.mjs does.
  if (stays.length) days[days.length - 1].endPlace = stays[stays.length - 1].place;
  return days;
}
function slots(stays, date) {
  return stays.flatMap(s => [[s.checkInDate, s.checkInMinute, 'تسجيل دخول مخطط — '], [s.checkOutDate, s.checkOutMinute, 'تسجيل خروج مخطط — ']]
    .filter(([d, m]) => d === date && m !== null).map(([, start, prefix]) => ({title: prefix + s.name, start, duration: 15})));
}

function createLodgingPreview(getModel, setModel) {
  function preview(body, model) {
    if (body?.baseRevision !== model.revision) throw fail(409, 'LODGING_REVISION_CONFLICT');
    const stays = normalize(model.days, body);
    const departureSet = model.days[model.days.length - 1].endPlace === stays[stays.length - 1]?.place;
    if (JSON.stringify(model.lodgingPlan?.stays ?? null) === JSON.stringify(stays) && departureSet) return {result: {status: 'lodging_unchanged', canAccept: false, saved: false}};
    const after = apply(model, stays), before = model.lodgingPlan?.stays ?? [];
    const days = model.days.map((d, i) => ({dayId: d.id, date: d.date, beforeStart: d.startPlace, beforeEnd: d.endPlace, afterStart: after[i].startPlace, afterEnd: after[i].endPlace, slots: slots(stays, d.date)}));
    const affected = days.filter(d => d.beforeStart !== d.afterStart || d.beforeEnd !== d.afterEnd || JSON.stringify(d.slots) !== JSON.stringify(slots(before, d.date))).map(d => d.dayId);
    return {keep: {stays}, result: {status: 'lodging_plan_preview', canAccept: true, saved: false, providerMutation: false, routeReviewRequired: true, affectedDays: affected, issues: [],
      stays: stays.map(s => ({...s, nights: (Date.parse(s.checkOutDate) - Date.parse(s.checkInDate)) / DAY})), days, proposal: proposal(model),
      note: 'معاينة: خطة مبيت أدخلها المسافر؛ ليست تأكيد حجز.'}};
  }
  return createChangePreview({path: 'lodging', tag: '9000', staleCode: 'LODGING_PREVIEW_STALE', recorded: 'lodging_plan_recorded', getModel, setModel, preview,
    apply: (model, p) => ({...model, days: apply(model, p.stays), lodgingPlan: {status: 'user_planned', stays: p.stays}})});
}
module.exports = {createLodgingPreview};
