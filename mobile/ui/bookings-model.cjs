// «حجوزاتي» (#310): one list of the trip's bookings, from mail and entered by hand, and recording a
// change or a cancellation the provider reported (booking-preview/accept, #307). Recording here
// changes nothing at the provider; a cancellation here does not cancel the booking there.
const f = require('./format.cjs');
const fm = require('./fixed-model.cjs');
const {parseTime} = require('../trip-presentation.cjs');

const LOCAL_ONLY = 'تسجيل الإلغاء هنا لا يلغي الحجز عند المزود.';
const span = (start, duration) => `من ${f.clock(start)} إلى ${f.clock(start + duration)}`;

function itemOf(model, activityId) {
  for (const [index, day] of (model?.days ?? []).entries()) {
    const item = day.items.find(i => i.activityId === activityId && (i.kind === 'booking' || i.kind === 'activity'));
    if (item) return {item, day, index};
  }
  return null;
}
function sourceLabel(booking, service) {
  if (String(service.sourceRef ?? '').startsWith('mail:')) return 'من بريدك';
  return service.evidence === 'legacy_provider_reported' ? 'من المزوّد' : 'أبلغت به';
}
// What the traveler can do with one service, and why not when they cannot.
function abilities(booking, service, found) {
  if (service.status === 'cancelled_reported') return {canUpdate: false, canCancel: false, reason: null};
  if (!found) return {canUpdate: false, canCancel: false, reason: 'ليس في البرنامج الآن.'};
  if (found.item.completed || found.day.activeResume) return {canUpdate: false, canCancel: false, reason: 'لا يُعدَّل بعد بدء اليوم أو انتهاء الزيارة.'};
  if (!service.serviceRef || !service.serviceType || !booking.provider || !booking.reference) return {canUpdate: false, canCancel: false, reason: 'سُجّل قبل حفظ مرجع الخدمة؛ لا يُعدَّل من هنا بعد.'};
  return {canUpdate: true, canCancel: true, reason: null};
}

function statusLabel(cancelled, manual) {
  if (cancelled) return 'ملغى';
  return manual ? 'ثابت' : 'مؤكد';
}
function serviceView(model, booking, service) {
  const found = itemOf(model, service.activityId), manual = fm.isManual(booking);
  const cancelled = service.status === 'cancelled_reported';
  return {
    key: service.id, activityId: service.activityId,
    title: found?.item.title ?? 'خدمة ملغاة',
    when: found ? `اليوم ${found.index + 1} · ${f.shortDate(found.day.date)} · ${span(found.item.start, found.item.duration)}` : null,
    place: found?.item.place ?? null,
    status: statusLabel(cancelled, manual),
    tone: cancelled ? 'neutral' : 'success',
    source: manual ? null : sourceLabel(booking, service),
    manual, cancelLabel: manual ? 'احذف الموعد' : 'سجّل إلغاءً',
    ...abilities(booking, service, found),
  };
}
function listView(model) {
  const bookings = (model?.bookings ?? []).map(b => ({
    id: b.id,
    heading: fm.isManual(b) ? 'موعد أدخلته' : [b.provider, b.reference ? `المرجع ${b.reference}` : null].filter(Boolean).join(' · '),
    services: b.services.map(s => serviceView(model, b, s)),
  }));
  return {bookings, empty: bookings.length ? null : 'لا حجوزات في هذه الرحلة بعد. ما يصل من بريدك يظهر هنا، وما تضيفه موعدًا ثابتًا.', note: LOCAL_ONLY};
}

function updateForm(model, activityId) {
  const found = itemOf(model, activityId);
  return found ? {dayId: found.day.id, start: f.clock(found.item.start), duration: String(found.item.duration)} : null;
}
function findService(model, activityId) {
  for (const b of model?.bookings ?? []) {
    const s = b.services.find(x => x.activityId === activityId);
    if (s) return {booking: b, service: s};
  }
  return null;
}
function base(model, booking, service, sourceRef) {
  return {baseRevision: model.revision, provider: booking.provider, reference: booking.reference, serviceRef: service.serviceRef, serviceType: service.serviceType, sourceRef};
}
// {body} for booking-preview, or {error}. `at` makes each report a distinct observation.
function updateRequest(model, activityId, form, at = new Date().toISOString()) {
  const hit = findService(model, activityId), found = itemOf(model, activityId);
  if (!hit || !found || !abilities(hit.booking, hit.service, found).canUpdate) return {error: 'لا يمكن تعديل هذا الحجز من هنا.'};
  const day = model.days.find(d => d.id === form.dayId);
  if (!day) return {error: 'اختر يومًا من أيام الرحلة.'};
  const start = parseTime(String(form.start).trim()), duration = Number(form.duration);
  if (start === null) return {error: 'اكتب الوقت بصيغة 16:30.'};
  if (!Number.isInteger(duration) || duration < 1 || start + duration > 1440) return {error: 'اختر مدة تنتهي قبل منتصف الليل.'};
  if (day.id === found.day.id && start === found.item.start && duration === found.item.duration) return {error: 'لم يتغير اليوم أو الوقت أو المدة.'};
  return {body: {...base(model, hit.booking, hit.service, `traveler-report:${at}`), status: 'confirmed', dayId: day.id, title: found.item.title, place: found.item.place, start, duration}};
}
function cancelRequest(model, activityId, at = new Date().toISOString()) {
  const hit = findService(model, activityId), found = itemOf(model, activityId);
  if (!hit || !found || !abilities(hit.booking, hit.service, found).canCancel) return {error: 'لا يمكن تسجيل إلغاء هذا الحجز من هنا.'};
  return {body: {...base(model, hit.booking, hit.service, `traveler-report:${at}`), status: 'cancelled'}};
}

const dayText = (model, w) => {
  const i = model.days.findIndex(d => d.id === w.dayId);
  return `اليوم ${i + 1} ${span(w.start, w.duration)}`;
};
// Before/after on the day, then «اعتمد». A cancellation always carries the local-only sentence.
function changePreviewView(model, preview, manual = false) {
  if (preview?.status === 'booking_duplicate') return {state: 'duplicate', text: 'هذا التغيير مسجّل من قبل.', canAccept: false, lines: [], issues: []};
  const base = fm.savedPreviewView(model, preview);
  const lines = [];
  if (preview?.before) lines.push(`قبل: ${dayText(model, preview.before)}`);
  lines.push(preview?.after ? `بعد: ${dayText(model, preview.after)}` : 'بعد: يُزال من البرنامج');
  const cancel = preview?.kind === 'cancel';
  return {state: base.state, canAccept: base.canAccept, issues: base.issues, lines,
    note: cancel && !manual ? LOCAL_ONLY : 'تسجيل محلي في رحلتك؛ لا نرسل شيئًا لأي جهة. تحتاج الانتقالات حوله إلى مراجعة.'};
}

module.exports = {LOCAL_ONLY, listView, updateForm, updateRequest, cancelRequest, changePreviewView, findService};
