// Fixed appointments when creating a trip (#309). The generation request already carries
// `fixedAppointments` (generation-form.cjs); this adds them by hand, before any server call.
// A fixed appointment is placed as given: Rihla never moves it (generation, «تأخرت», alternatives).
const f = require('./format.cjs');
const {parseTime} = require('../trip-presentation.cjs');
const {acceptanceFor} = require('./change-model.cjs');

const DAY = 86400000;
// No count limit (owner, 2026-12-08): each appointment must fit inside the day's hours and not
// overlap another, which already bounds how many a trip can hold.
const DURATIONS = [{value: '30', label: 'نصف ساعة'}, {value: '60', label: 'ساعة'}, {value: '90', label: 'ساعة ونصف'}, {value: '120', label: 'ساعتان'}, {value: '180', label: '3 ساعات'}];
const iso = ms => new Date(ms).toISOString().slice(0, 10);

function tripDates(form) {
  const t = Date.parse(form.startDate);
  if (!Number.isFinite(t) || !Number.isInteger(form.days) || form.days < 1) return [];
  return Array.from({length: form.days}, (_, i) => iso(t + i * DAY));
}
function dayOptions(form) {
  return tripDates(form).map((date, i) => ({value: date, label: `اليوم ${i + 1} · ${f.shortDate(date)}`}));
}
function blank(form) {
  return {title: '', place: '', date: tripDates(form)[0] ?? '', start: '', duration: '60'};
}

// Same rules as generation-form, said in the traveler's words; null when the appointment can be added.
function check(form, a, others = form.fixed ?? []) {
  if (!a.title.trim() || a.title.trim().length > 200) return 'اكتب اسم الموعد.';
  if (!a.place.trim() || a.place.trim().length > 300) return 'اكتب مكان الموعد.';
  if (!tripDates(form).includes(a.date)) return 'اختر يومًا من أيام الرحلة.';
  const at = parseTime(a.start.trim()), duration = Number(a.duration);
  if (at === null) return 'اختر الوقت.';
  if (!Number.isInteger(duration) || duration < 1 || duration > 720) return 'اختر مدة الموعد.';
  const dayStart = parseTime(form.start), dayEnd = parseTime(form.end);
  if (at < dayStart || at + duration > dayEnd) return `يجب أن يقع الموعد بين ${form.start} و${form.end}.`;
  const clash = others.find(o => o.date === a.date && at < parseTime(o.start) + Number(o.duration) && parseTime(o.start) < at + duration);
  if (clash) return `يتداخل مع «${clash.title}».`;
  return null;
}

function add(form, a) {
  const clean = {title: a.title.trim(), place: a.place.trim(), date: a.date, start: a.start.trim(), duration: String(Number(a.duration))};
  const fixed = [...(form.fixed ?? []), clean].sort((x, y) => x.date.localeCompare(y.date) || parseTime(x.start) - parseTime(y.start));
  return {...form, fixed};
}
function remove(form, index) {
  const fixed = (form.fixed ?? []).filter((_, i) => i !== index);
  const next = {...form, fixed};
  if (form.timeReview && !fixed.some(slot => slot.reviewBookingTime)) {
    delete next.timeReview;
  }
  return next;
}

// The list under «مواعيد ثابتة». An appointment left outside the trip after changing the dates
// is flagged, not silently dropped: the traveler removes it or changes the dates back.
function listView(form) {
  const flexible = form.choices && (!form.startDate || !form.lastDate);
  const dates = flexible ? [] : tripDates(form);
  const items = (form.fixed ?? []).map((a, i) => {
    const at = parseTime(a.start), end = at === null ? null : at + Number(a.duration);
    const day = dates.indexOf(a.date);
    const prefix = day >= 0 ? `اليوم ${day + 1} · ` : '';
    const date = flexible ? f.fullDate(a.date) : f.shortDate(a.date);
    return {key: `${a.date}-${a.start}-${i}`, index: i, title: a.title, place: a.place,
      ...(a.reviewBookingTime ? {reviewBookingTime:true} : {}),
      when: `${prefix}${date} · من ${a.start} إلى ${f.clock(end) ?? ''}`,
      outside: !flexible && day < 0 ? 'خارج تواريخ الرحلة؛ احذفه أو عدّل التواريخ.' : null};
  });
  return {items, canAdd: dates.length > 0, note: flexible ? 'تغيير فترة السفر لا يغيّر تاريخ الموعد.' : 'لا يحرّكه رِحلة أبدًا: يُبنى اليوم حوله.'};
}


// ── On a saved trip (#309, part 2) ─────────────────────────────────────────────
// The server records a fixed appointment on a saved trip as a user-reported booking
// (booking-preview, #307). A booking reference is optional for the traveler: without one,
// the provider is `manual` and the reference is the slot itself. Nothing is sent to a provider.
const MANUAL = 'manual';
const isManual = booking => booking?.provider === MANUAL;
const text = (x, n) => typeof x === 'string' && x.trim().length > 0 && x.trim().length <= n;

function savedForm(dayId) {
  return {dayId, title: '', place: '', start: '', duration: '60', provider: '', reference: ''};
}
function savedDayOptions(model) {
  return (model?.days ?? []).map((d, i) => ({value: d.id, label: `اليوم ${i + 1} · ${f.shortDate(d.date)}`}));
}
// {body} for POST booking-preview (BookingPreviewRequest), or {error} in Arabic.
function savedRequest(model, form, linkActivityId = null) {
  if (!Number.isSafeInteger(model?.revision)) return {error: 'أعد فتح البرنامج.'};
  const day = model.days.find(d => d.id === form.dayId);
  if (!day) return {error: 'اختر يومًا من أيام الرحلة.'};
  if (!text(form.title, 200)) return {error: 'اكتب اسم الموعد.'};
  if (!text(form.place, 300)) return {error: 'اكتب مكان الموعد.'};
  const start = parseTime(form.start.trim()), duration = Number(form.duration);
  if (start === null) return {error: 'اختر الوقت.'};
  if (!Number.isInteger(duration) || duration < 1 || start + duration > 1440) return {error: 'اختر مدة تنتهي قبل منتصف الليل.'};
  const provider = form.provider.trim(), reference = form.reference.trim();
  if (!!provider !== !!reference) return {error: 'اكتب الجهة ورقم الحجز معًا، أو اتركهما فارغين.'};
  if (provider.length > 120 || reference.length > 160) return {error: 'الجهة أو رقم الحجز طويل جدًا.'};
  if (provider.toLowerCase() === MANUAL) return {error: 'اكتب اسم الجهة كما في الحجز.'};
  const slot = `${day.date}T${form.start.trim()}`;
  return {body: {baseRevision: model.revision, provider: provider || MANUAL, reference: reference || slot, serviceRef: 'appointment', serviceType: 'activity',
    status: 'confirmed', sourceRef: `traveler-entry:${slot}`, dayId: day.id, title: form.title.trim(), place: form.place.trim(), start, duration,
    ...(linkActivityId ? {linkActivityId} : {})}};
}

const ISSUE = {OVERLAP: 'يتداخل مع نشاط آخر في اليوم نفسه.', DAY_END: 'ينتهي بعد نهاية اليوم في البرنامج.', WINDOW_CONFLICT: 'يتعارض مع موعد محدد لنشاط آخر.',
  ARRIVAL_CONFLICT: 'لا يتسع الوقت للوصول إليه من النشاط السابق.', DAY_CONTINUITY: 'يتعارض مع ترتيب اليوم.'};
const issueText = i => ISSUE[i.code] ?? 'يتعارض مع البرنامج في هذا اليوم.';
const titleOf = (model, activityId) => model.days.flatMap(d => d.items).find(i => i.activityId === activityId)?.title;
const span = (start, duration) => `من ${f.clock(start)} إلى ${f.clock(start + duration)}`;

// What the traveler decides on: add as is, link to the matching visit, or change the time.
function savedPreviewView(model, preview) {
  if (preview?.status === 'booking_duplicate') return {state: 'duplicate', text: 'هذا الموعد مسجّل من قبل في الوقت نفسه.', canAccept: false};
  if (preview?.status === 'booking_link_selection') {
    return {state: 'link', canAccept: false, text: 'في برنامجك نشاط في الوقت نفسه. اختر ما تريد:',
      candidates: preview.candidates.map(c => ({activityId: c.activityId, selectable: c.selectable,
        text: c.selectable ? `«${c.title}» ${span(c.start, c.duration)}: اجعله هو الموعد الثابت` : `«${c.title}» ${span(c.start, c.duration)}: يتعارض مع الموعد؛ غيّر الوقت أو احذفه أولًا`}))};
  }
  const after = preview?.after, dayIndex = model.days.findIndex(d => d.id === after?.dayId);
  const issues = (preview?.issues ?? []).filter(i => i.blocking).map(i => ({key: `${i.code}:${i.activityId ?? ''}`, text: i.activityId && titleOf(model, i.activityId) ? `${issueText(i)} («${titleOf(model, i.activityId)}»)` : issueText(i)}));
  const what = preview?.kind === 'link' ? `يصبح «${after?.title}» موعدًا ثابتًا` : `يُضاف «${after?.title}» موعدًا ثابتًا`;
  return {state: issues.length ? 'conflict' : 'ready', canAccept: preview?.canAccept === true && issues.length === 0, issues,
    text: after ? `${what} في اليوم ${dayIndex + 1} ${span(after.start, after.duration)}.` : '',
    note: 'لا يحرّكه رِحلة بعد ذلك، ولا نحجز أو نرسل شيئًا لأي جهة. تحتاج الانتقالات حوله إلى مراجعة.'};
}
function savedAccept(model, preview) {
  return acceptanceFor(model, preview, 'booking_change_preview');
}
const ERRORS = {
  BOOKING_REVISION_CONFLICT: 'تغيّر البرنامج؛ أعد فتحه ثم أضف الموعد.',
  BOOKING_PREVIEW_STALE: 'انتهت صلاحية المعاينة أو تغيّر البرنامج؛ راجع من جديد.',
  BOOKING_CHANGE_CONFLICT: 'تغيّر البرنامج فصار الموعد يتعارض معه؛ راجع من جديد.',
  BOOKING_ACTIVE_OR_COMPLETED: 'لا يمكن تعديل يوم بدأ أو فيه نشاط مكتمل.',
  BOOKING_DAY_NOT_FOUND: 'اليوم غير موجود في البرنامج.',
  BOOKING_LINK_MISMATCH: 'تغيّر النشاط المطابق؛ راجع من جديد.',
  BOOKING_LINK_SELECTION_REQUIRED: 'في البرنامج نشاط مطابق؛ اختره أو غيّر الوقت.',
  BOOKING_CANCELLED_SERVICE_REVIEW_REQUIRED: 'سجّلت إلغاء موعد بهذا الوقت من قبل؛ اختر وقتًا آخر.',
  BOOKING_INPUT_INVALID: 'راجع بيانات الموعد.',
  BOOKING_HISTORY_CAPACITY: 'بلغت الرحلة حد السجلات.',
  FIXTURE_OPERATION_BLOCKED: 'غير متاح على خادم الاختبار.',
  BOOKING_SERVICE_NOT_FOUND: 'الخدمة لم تعد في البرنامج؛ أعد فتح الحجوزات.',
  BOOKING_OLD_OBSERVATION: 'هذا التغيير مسجّل من قبل.',
  BOOKING_SERVICE_TYPE_CONFLICT: 'نوع الخدمة يختلف عن المسجّل؛ راجع الحجز.',
  BOOKING_LEGACY_RECONCILIATION_REQUIRED: 'سُجّل هذا الحجز قبل حفظ مرجع الخدمة؛ لا يُعدَّل من هنا بعد.',
};
function savedError(e) {
  return ERRORS[e?.code ?? e?.error] ?? (e?.status === 404 || e?.status === 405 ? 'إضافة موعد ثابت غير متاحة من الخادم بعد.' : 'تعذر إضافة الموعد.');
}

module.exports = {DURATIONS, tripDates, dayOptions, blank, check, add, remove, listView,
  MANUAL, isManual, savedForm, savedDayOptions, savedRequest, savedPreviewView, savedAccept, savedError};
