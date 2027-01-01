// «رحلة جديدة»: basics → generation draft → route review → approval (#34, #113).
// Contract: GenerationInput, ItineraryDraft, RouteReviewTemplate, ItinerarySaved (/itineraries/*).
// The request is built by the shared generation-form rules so both UIs send the same thing.
const am = require('./activity-model.cjs');
const dm = require('./day-model.cjs');
const gf = require('../generation-form.cjs');
const {dayBase} = require('./day-base.cjs');
const {parseTime} = require('../trip-presentation.cjs');
const f = require('./format.cjs');
const em = require('./edit-model.cjs');
const DAY = 86400000;

// Destination → IANA zone, so the traveler never types a zone. Unknown cities pick from ZONES.
const CITY_ZONES = [
  [['إسطنبول', 'اسطنبول', 'istanbul'], 'Europe/Istanbul'],
  [['مدريد', 'برشلونة', 'جيرونا', 'إشبيلية', 'غرناطة', 'فالنسيا', 'madrid', 'barcelona', 'girona', 'seville', 'granada', 'valencia'], 'Europe/Madrid'],
  [['باريس', 'نيس', 'paris', 'nice'], 'Europe/Paris'],
  [['لندن', 'إدنبرة', 'london', 'edinburgh'], 'Europe/London'],
  [['روما', 'ميلانو', 'فلورنسا', 'البندقية', 'rome', 'milan', 'florence', 'venice'], 'Europe/Rome'],
  [['فيينا', 'vienna'], 'Europe/Vienna'],
  [['أمستردام', 'amsterdam'], 'Europe/Amsterdam'],
  [['دبي', 'أبوظبي', 'dubai', 'abu dhabi'], 'Asia/Dubai'],
  [['القاهرة', 'cairo'], 'Africa/Cairo'],
  [['الرياض', 'جدة', 'أبها', 'العلا', 'riyadh', 'jeddah', 'abha', 'alula'], 'Asia/Riyadh'],
  [['كوالالمبور', 'لنكاوي', 'kuala lumpur', 'langkawi'], 'Asia/Kuala_Lumpur'],
  [['طوكيو', 'كيوتو', 'tokyo', 'kyoto'], 'Asia/Tokyo'],
  [['بانكوك', 'بوكيت', 'bangkok', 'phuket'], 'Asia/Bangkok'],
  [['جاكرتا', 'بالي', 'jakarta', 'bali'], 'Asia/Jakarta'],
  [['تبليسي', 'tbilisi'], 'Asia/Tbilisi'],
  [['باكو', 'baku'], 'Asia/Baku'],
];
const ZONES = [
  ['Europe/Istanbul', 'تركيا'], ['Europe/Madrid', 'إسبانيا'], ['Europe/Paris', 'فرنسا'], ['Europe/London', 'بريطانيا'],
  ['Europe/Rome', 'إيطاليا'], ['Asia/Dubai', 'الإمارات'], ['Asia/Riyadh', 'السعودية'], ['Africa/Cairo', 'مصر'],
  ['Asia/Kuala_Lumpur', 'ماليزيا'], ['Asia/Bangkok', 'تايلاند'], ['Asia/Tokyo', 'اليابان'], ['Asia/Tbilisi', 'جورجيا'],
].map(([value, label]) => ({value, label}));

function zoneFor(destination, exact=false) {
  const d = String(destination ?? '').trim().toLowerCase();
  const match = d && CITY_ZONES.find(([names]) => names.some(n => exact ? d===n : d.includes(n)));
  return match ? match[1] : null;
}

const INTERESTS = [
  ['history', 'تاريخ'], ['culture', 'ثقافة'], ['art', 'فن'], ['nature', 'طبيعة'], ['food', 'طعام'], ['markets', 'أسواق'],
  ['shopping', 'تسوق'], ['family', 'عائلي'], ['local_experiences', 'تجارب محلية'], ['workshops', 'ورش'], ['sport', 'رياضة'],
].map(([value, label]) => ({value, label}));
const PACES = [{value: 'calm', label: 'هادئ', max: 2}, {value: 'balanced', label: 'متوازن', max: 3}, {value: 'full', label: 'مكثف', max: 5}];
const MAX_DAYS = 14;// owner decision (#113, 2026-12-06); server accepts and reviews 14 days (#451, #453, #456).

const iso = ms => new Date(ms).toISOString().slice(0, 10);
const MAX_PARTY = 20;
function initialForm(now = Date.now()) {
  return {destination: '', startDate: iso(now + 14 * DAY), days: 3, adults: 1, children: 0, basePlace: '', zone: null, mode: 'walk', start: '09:00', end: '20:00', interests: [], pace: 'balanced'};
}

// Zone: explicit choice wins; otherwise derived from the destination.
const zoneOf = form => form.zone ?? zoneFor(form.destination);

function endDate(form) {
  const t = Date.parse(form.startDate);
  return Number.isFinite(t) ? iso(t + (form.days - 1) * DAY) : '';
}

// #607 (owner, 17 Dec): no consent tick. Pressing «اقترح البرنامج» sends the current inputs, and
// nothing is sent before it. attemptKey names exactly the values sent: one attempt per key, so a
// second press or a reload with the same inputs reads the same request back, never a new one.
function attemptKey(form, now = Date.now()) {
  // Use the exact serialized request, with a constant placeholder for the per-attempt id.
  return JSON.stringify(buildRequest(form, '00000000-0000-4000-8000-000000000000', now));
}
// A resumed attempt stores no original fields. Never infer a change from defaults.
function changedAttempt(form, key, now = Date.now()) {
  return key != null && !check(form, now) && attemptKey(form, now) !== key;
}
const SEND_NOTE = 'عند الضغط، تُرسل بيانات الرحلة الحالية لإعداد البرنامج.';
const UNVERIFIED = 'تعذّر التحقق من طلبك السابق، ولم نرسل طلبًا جديدًا. حاول استرجاعه بعد قليل.';

function buildRequest(form, requestId, now = Date.now()) {
  return buildFields(form, requestId, now, form.wholeJourney ? gf.buildWholeGeneration : gf.buildGeneration);
}
function previewRequest(form, requestId, now = Date.now()) {
  const body=buildFields({...form,wholeJourney:true},requestId,now,gf.previewFields);
  const scenario=require('./general-traveler-fields.cjs').travelerScenario(form);
  if(scenario)body.travelerScenario=scenario;
  if(form.appointmentZone?.trim())body.planning.zone=form.appointmentZone.trim();
  if(form.originCountry?.trim()&&body.origin)body.originCountry=form.originCountry.trim();
  if(!body.fixedAppointments.length)delete body.fixedAppointments;
  const prefs=body.activityPreferences;
  if(!prefs.interests.length&&!prefs.maxDailyActivities&&!prefs.childAges)delete body.activityPreferences;
  return body;
}
function buildFields(form, requestId, now, build) {
  const zone = form.wholeJourney ? undefined : zoneOf(form);
  if (!form.wholeJourney && !zone) throw new Error('اختر البلد ليُحسب توقيت الوجهة.');
  if (!Number.isInteger(form.days) || form.days < 1 || form.days > MAX_DAYS) throw new Error(`عدد الأيام من 1 إلى ${MAX_DAYS}.`);
  const pace = form.wholeJourney ? form.wholePace : form.pace;
  const mode = form.wholeJourney ? form.wholeMode : form.mode;
  const max = PACES.find(p => p.value === pace)?.max;
  const point = form.wholeJourney && !form.basePlace.trim() && !form.dayPoint?.trim() ? undefined : dayBase(form);
  const legacy = {appointmentZone: form.appointmentZone, selectedHours: form.selectedHours, origin: form.origin, destination: form.destination, startDate: form.startDate, endDate: endDate(form), basePlace: point, zone, mode: mode || undefined, start: form.start, end: form.end, interests: form.interests, maxDailyActivities: max ? String(max) : '', minGap: '', fixed: form.fixed ?? []};
  // «من المسافرون؟» (owner, 11 Dec): asked in the first step; GenerationInput.travelers.
  if (!Number.isInteger(form.adults) || form.adults < 1 || form.adults > MAX_PARTY) throw new Error(`عدد البالغين من 1 إلى ${MAX_PARTY}.`);
  if (!Number.isInteger(form.children) || form.children < 0 || form.children > MAX_PARTY) throw new Error(`عدد الأطفال من 0 إلى ${MAX_PARTY}.`);
  const body = build===gf.previewFields ? build(legacy,requestId,now,form.preferences) : build(legacy, requestId, true, now);
  return withTravelers(form,body,build===gf.previewFields);
}
function withTravelers(form,body,preview) {
  if (form.wholeJourney && (form.travelerCase || preview)) {
    if (form.travelModes?.length) body.planning.mobility = {kind:'prefer', modes:[...form.travelModes]};
    if (form.children && form.childAges?.length) body.activityPreferences.childAges = form.childAges.slice(0,form.children);
  }
  if(preview&&form.choices&&!form.partySelected)return body;
  return {...body, travelers: {adults: form.adults, children: form.children}};
}

// «ساعات اليوم» (#21): the daily window the planner fills, edited in 30-minute steps.
// The request builder already rejects a day shorter than two hours; the bounds keep the steppers inside that.
const DAY_STEP = 30, MIN_DAY = 120, LAST_END = 1410;
function dayHours(form) {
  const start = parseTime(form.start), end = parseTime(form.end);
  const s = start ?? 540, e = end ?? 1200;
  return {start: s, end: e, startMin: 0, startMax: e - MIN_DAY, endMin: s + MIN_DAY, endMax: LAST_END, step: DAY_STEP, text: `${f.clock(s)}–${f.clock(e)}`};
}
function setDayHour(form, key, minute) {
  const h = dayHours(form);
  const lo = key === 'start' ? h.startMin : h.endMin, hi = key === 'start' ? h.startMax : h.endMax;
  if (!Number.isInteger(minute) || minute < lo || minute > hi) return form;
  const next = {...form, [key]: f.clock(minute)};
  if (form.wholeJourney) next.selectedHours = {...form.selectedHours, [key]: true};
  return next;
}

// Validate before asking for a request id, so a form error costs no server call.
function check(form, now = Date.now()) {
  try {
    const item = form.travelerCase;
    const body = buildRequest(form, item?.input.requestId ?? '00000000-0000-4000-8000-000000000000', now);
    return item ? require('./traveler-case.cjs').caseProblem(form, item, body) : null;
  } catch (e) { return e.message; }
}

function dayTitle(day, i) {
  return `اليوم ${i + 1} · ${f.dayDate(day.date)}`;
}

const NOTHING_FOUND = 'لم نجد أنشطة نستطيع التحقق منها لهذه الرحلة، فلا يُحفظ برنامج فارغ. جرّب «أضف نشاطًا مقترحًا» ليوم، أو ابدأ من جديد بوجهة أو اهتمامات أخرى.';

// #21 (iPhone): a draft without the legacy model (the model's plan, #557) is not this view's.
// Before #555 the screen built this view from that envelope and the uncaught TypeError closed the
// app in a release build (SIGABRT via the native exception reporter). Null, never a throw.
function draftView(draft, now = Date.now()) {
  const model = draft?.model;
  if (!Array.isArray(model?.days)) return null;
  const names = new Map((model.candidates ?? []).map(c => [c.activityId, c.name]));
  const expired = draft.status !== 'itinerary_saved' && Date.parse(draft.expiresAt) <= now;
  const days = model.days.map((d, i) => {
    const visits = d.items.filter(it => it.kind === 'activity' || it.kind === 'booking');
    return {
      dayId: d.id, title: dayTitle(d, i), empty: visits.length === 0,
      items: visits.map(it => ({id: it.id, activityId: it.activityId, time: f.clock(it.start), title: it.title, place: it.place !== it.title ? it.place : null, fixed: !!(it.fixed || it.protected), length: dm.visitLength(it), source: am.sourceLine(it, model.sources), editable: it.kind === 'activity' && !(it.fixed || it.protected)})),
    };
  });
  // #483: a draft with no visit on any day is said once, and is not offered for review or saving.
  const nothing = days.length > 0 && days.every(d => d.empty);
  if (nothing) for (const d of days) d.empty = false;
  const c = draft.coverage;
  return {
    title: draft.trip?.destination ?? 'مسودة الرحلة',
    nothing: nothing ? NOTHING_FOUND : null,
    summary: draftSummary(c),
    days,
    issues: (draft.issues ?? []).map(x => x.message ?? x.code),
    withheld: (draft.withheld ?? []).map(w => `${names.get(w.activityId) ?? 'نشاط'}: ${w.reason}`),
    expired,
    canReview: !expired && !nothing && draft.status === 'itinerary_draft' && draft.routeReviewAvailable === true,
    blockedNote: nothing || draft.routeReviewAvailable ? null : 'لا يمكن اعتماد هذه المسودة قبل معالجة الأيام الناقصة أو التعارضات أعلاه.',
    note: 'مسودة غير معتمدة: الأوقات تقديرية، والتوفر والأسعار غير مؤكدة، ولا حجز.',
  };
}

// Draft edits before saving (#34): request bodies follow the server's closed key sets.
function editRequest(edit, revision, candidateId) {
  if (edit.kind === 'remove') return {kind: 'remove', baseRevision: revision, activityId: edit.activityId};
  return gf.candidateEdit(edit.kind === 'replace' ? {kind: 'replace', activityId: edit.activityId} : {kind: 'complete', dayId: edit.dayId}, revision, candidateId);
}

// Route check per alternative (#279): whole-day estimate after the swap, including the return to
// the lodging. It orders and explains; picking still goes through preview, route review and approval.
const ROUTE_REASON = {
  MODE_REQUIRES_TIMETABLE_REVIEW: 'النقل العام يحتاج مراجعة الجداول؛ لم نقدّر المسار.',
  PLACE_SELECTION_REQUIRED: 'حدّد مواقع المحطات أولًا لنقدّر المسار.',
  ROUTE_SEARCH_LIMITED: 'لم نقدّر مسار هذا البديل ضمن حد الطلبات.',
  ROUTE_ESTIMATE_UNAVAILABLE: 'تعذّر تقدير المسار الآن.',
  VISIT_EVIDENCE_REQUIRED: 'موعد الزيارة يحتاج تحققًا قبل تقدير المسار.',
  PUBLISHED_POINT_REVIEW_REQUIRED: 'موقع البديل يحتاج تأكيدًا قبل تقدير المسار.',
  ROUTE_PROVIDER_NOT_CONFIGURED: 'تقدير المسارات غير مفعّل الآن.',
  TRANSIT_ALTERNATIVE_REVIEW_REQUIRED: 'لا يتسع مشيًا، وقد يتسع بالنقل العام؛ اختر الوسيلة وراجعها قبل الاعتماد.',
  WALK_ALTERNATIVE_REVIEW_REQUIRED: 'لا يتسع بالنقل العام، وقد يتسع مشيًا؛ اختر الوسيلة وراجعها قبل الاعتماد.',
};
const minutesText = n => f.minutes(n, true);
function travelText(delta) {
  if (delta == null) return 'اليوم يكتمل بهذا البديل حسب التقدير.';
  if (delta === 0) return 'لا يغيّر زمن التنقل في اليوم.';
  return delta > 0 ? `يزيد التنقل في اليوم ${minutesText(delta)}.` : `يوفّر ${minutesText(-delta)} من التنقل في اليوم.`;
}
function routeView(check) {
  if (!check) return null;
  if (check.status === 'day_route_estimate_fits') return {tone: 'ok', text: travelText(check.dayTravelDeltaMinutes ?? check.routeDeltaMinutes), blocked: false};
  if (check.status === 'day_route_conflict' || check.status === 'local_route_conflict')
    return {tone: 'warn', text: 'لا يكتمل اليوم بهذا البديل: الانتقالات لا تتسع قبل المواعيد التالية أو العودة للسكن.', blocked: true};
  return {tone: 'neutral', text: ROUTE_REASON[check.reason] ?? 'لم نتحقق من مسار هذا البديل بعد.', blocked: false};
}
const RANK = {day_route_estimate_fits: 0, conditional: 1, undefined: 1, day_route_conflict: 2, local_route_conflict: 2};
function optionsView(result) {
  const r = result.replaced;
  const options = result.options.map((o, i) => ({
    id: o.candidateId, name: o.name, place: o.place !== o.name ? o.place : null,
    time: `${f.clock(o.start)} · ${f.minutes(o.duration)}`,
    shift: o.shiftMinutes ? `يُزاح ما بعده ${f.minutes(o.shiftMinutes, true)}` : null,
    source: o.sourceUrls.length ? 'له مصدر منشور' : 'بلا مصدر مرتبط بعد',
    route: routeView(o.routeCheck), rank: RANK[o.routeCheck?.status] ?? 1, order: i,
  })).sort((a, b) => a.rank - b.rank || a.order - b.order).map(({rank, order, ...o}) => o);
  return {
    title: r ? `بدائل «${r.title}»` : 'أنشطة مقترحة لهذا اليوم',
    note: result.note,
    limited: result.searchLimited ? 'قدّرنا مسارات بعض البدائل فقط ضمن حد الطلبات.' : null,
    empty: result.options.length ? null : (r ? 'لا بديل يتسع في الوقت نفسه الآن.' : 'لا اقتراحات تتسع في هذا اليوم الآن.'),
    options,
  };
}

function editPreviewView(result, model) {
  const title = id => model.days.flatMap(d => d.items).find(i => i.activityId === id)?.title ?? 'النشاط';
  let text;
  if (result.status === 'replacement_preview') text = `«${result.candidate.name}» بدل «${result.replaced.title}» في ${f.clock(result.candidate.start)}.`;
  else if (result.status === 'completion_preview') text = `يُضاف «${result.candidate.name}» في ${f.clock(result.candidate.start)}.`;
  else if (result.status === 'edit_preview') text = result.changes.map(c => (c.kind === 'remove' ? `يُحذف «${title(c.activityId)}» من المسودة.` : `يتغير «${title(c.activityId)}».`)).join(' ');
  else return {blocked: true, text: 'لا يمكن تطبيق هذا التعديل.', issues: (result.issues ?? []).map(x => x.message ?? x.code)};
  const n = result.affectedDays?.length ?? 0;
  return {blocked: false, text, issues: (result.issues ?? []).map(x => x.message ?? x.code), affected: n > 1 ? `يؤثر في ${daysAfterIn(n)}` : null, note: result.note};
}

// Days after «في» (genitive dual «يومين»).
const daysAfterIn = n => f.arabicCount(n, {one: 'يوم واحد', two: 'يومين', few: k => `${k} أيام`, many: k => `${k} يومًا`});
// «9 أنشطة في 3 أيام»، «14 نشاطًا في 12 من 14 يومًا»: counts agree with the number (#113: up to 14 days).
function draftSummary(c) {
  const acts = f.arabicCount(c.scheduledActivities, {zero: 'لا أنشطة', one: 'نشاط واحد', two: 'نشاطان', few: k => `${k} أنشطة`, many: k => `${k} نشاطًا`});
  const total = daysAfterIn(c.totalDays);
  return c.daysWithActivities === c.totalDays ? `${acts} في ${total}` : `${acts} في ${c.daysWithActivities} من ${total}`;
}
function generationError(e) {
  if (e?.offline) return 'لا اتصال؛ لم يُرسل الطلب.';
  if (e?.status === 404 || e?.status === 405) return 'توليد البرامج غير متاح على هذا الخادم بعد.';
  // The server refused these inputs; its code is for the log, not the traveler.
  if (e?.status === 400) return 'لم يقبل الخادم هذه المدخلات، فلم يُعدّ برنامج ولم يُحفظ شيء. راجع الأساسيات ثم أعد المحاولة.';
  return e?.message || 'تعذر توليد المسودة.';
}
// Edits to a draft (#312, iPhone): an edit failure is not «generation unavailable». The server's
// code comes first (#447 review): an expired draft cannot be saved, so saving is suggested only
// when the draft is still open for review and approval.
const reviewable = (draft, now) => draft?.status === 'itinerary_draft' && draft.routeReviewAvailable === true && Date.parse(draft.expiresAt) > now;
function editError(e, draft = null, now = Date.now()) {
  if (e?.code === 'GENERATION_DRAFT_UNAVAILABLE') return 'انتهت مدة المسودة أو لم تعد متاحة (30 دقيقة)؛ لم يُطبَّق التعديل. ابدأ رحلة جديدة، أو استرجعها إن كان إعدادها ما زال جاريًا.';
  if (e?.code === 'GENERATION_EDIT_STALE') return 'تغيّرت المسودة أو اعتُمدت قبل التعديل؛ لم يُطبَّق شيء. افتح المسودة الحالية ثم أعد المحاولة.';
  if (!e?.code && (e?.status === 404 || e?.status === 405)) {
    return reviewable(draft, now)
      ? 'تعديل المسودة غير متاح على هذا الخادم بعد؛ بقيت كما هي. راجعها واحفظها، ثم عدّل البرنامج من رحلاتي.'
      : 'تعديل المسودة غير متاح على هذا الخادم بعد؛ لم يُطبَّق التعديل.';
  }
  // Server edit codes (a fixed activity, a duplicate…) keep their wording from edit-model.
  return em.editError(e);
}

// A generation that outlives the app (#320): only the request ID and the destination the traveler
// typed are kept on the device, per account, for at most an hour from the request. The server
// keeps a finished draft for 30 minutes; reading it back never starts a new search.
const PENDING_TTL_MS = 60 * 60000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function pendingRecord(requestId, destination, now = Date.now()) {
  if (!UUID.test(requestId ?? '')) throw new Error('معرّف الطلب غير صالح');
  return {v: 1, requestId, destination: String(destination ?? '').trim().slice(0, 80), savedAt: now};
}
function readPending(text, now = Date.now()) {
  let p;
  try { p = JSON.parse(text ?? 'null'); } catch { return null; }
  if (p?.v !== 1 || !UUID.test(p.requestId ?? '') || typeof p.destination !== 'string' || !Number.isFinite(p.savedAt)) return null;
  const age = now - p.savedAt;
  return age >= 0 && age <= PENDING_TTL_MS ? p : null;
}
// Only the immediate predecessor, with its original expiry, while a replacement is uncertain.
function previousPending(record, now = Date.now()) {
  const p = record?.previous;
  if (!p || p.requestId === record.requestId || p.savedAt > record.savedAt) return null;
  const valid = readPending(JSON.stringify(p), now);
  return valid ? pendingRecord(valid.requestId, valid.destination, valid.savedAt) : null;
}
function pendingView(p) {
  const where = p.destination ? `«${p.destination}»` : 'رحلتك';
  return {title: `برنامج ${where} كان قيد الإعداد`, text: 'نتحقق من حالة طلبك ونسترجع البرنامج دون إعادة البحث.', cta: 'استرجعه', dismiss: 'تجاهله'};
}
// #485: what «رحلة جديدة» becomes when the traveler leaves it. A request made in this flow (the
// pending record is not older than the flow) is reopened from the server on return; a flow with no
// request yet, or one already reopening, is left as it is.
function reopenOnReturn(flow, record, openedAt) {
  if (!flow || flow.resume || !record) return flow;
  return record.savedAt >= openedAt ? {resume: record} : flow;
}
// Not found: still being built, or the 30-minute draft has ended. Never retried automatically.
function resumeError(e) {
  if (e?.code === 'GENERATION_DRAFT_UNAVAILABLE' || e?.status === 404) return 'لم نجد المسودة: ربما ما زال البحث جاريًا أو انتهت مدتها (30 دقيقة). حاول بعد قليل، أو ابدأ رحلة جديدة.';
  return generationError(e);
}

module.exports = {previewRequest,MAX_PARTY, initialForm, buildRequest, attemptKey, changedAttempt, SEND_NOTE, UNVERIFIED, check, endDate, zoneFor, zoneOf, draftView, draftSummary, generationError, editError, editRequest, optionsView, editPreviewView, ZONES, INTERESTS, PACES, MAX_DAYS,
  PENDING_TTL_MS, pendingRecord, previousPending, dayHours, setDayHour, readPending, pendingView, resumeError, reopenOnReturn};
