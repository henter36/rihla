// Preview of «أعد حساب التنقل» (#311): the no-op proposal (delay 0) echoes the day unchanged and
// opens the same route review every edit uses. Any other delay is not mirrored in the preview.
const pe = require('./preview-edits.cjs');
const clone = x => JSON.parse(JSON.stringify(x));
const fail = (status, message) => Object.assign(new Error(message), {status});

function storedDay(d) {
  const activities = d.items.filter(i => i.kind !== 'transition' && i.kind !== 'note')
    .map(i => ({id: i.activityId, title: i.title, place: i.place, start: i.start, duration: i.duration, ...(i.fixed ? {fixed: true} : {})}));
  return {id: d.id, date: d.date, zone: d.zone, startPlace: d.startPlace, endPlace: d.endPlace, start: d.start, end: d.end, mode: d.mode, activities};
}

function propose(model, saved, body, seq) {
  const day = model.days.find(d => d.id === body?.day);
  if (body?.kind !== 'delay' || body.minutes !== 0 || !day) throw fail(422, 'غير مدعوم في المعاينة');
  const id = 'preview-recheck-' + seq;
  return {
    id,
    stored: {next: clone(model), tpl: pe.template(clone(model), 'trip-ist', saved, [day.id])},
    result: {id, baseRevision: model.revision, next: {id: 'trip-ist', revision: model.revision, days: [storedDay(day)], routes: []}, issues: [], affected: [day.id], requiresRouteReview: true},
  };
}

module.exports = {propose, storedDay};
