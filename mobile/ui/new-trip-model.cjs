// «رحلة جديدة»: basics → generation draft → route review → approval (#34, #113).
// Contract: GenerationInput, ItineraryDraft, RouteReviewTemplate, ItinerarySaved (/itineraries/*).
// The request is built by the shared generation-form rules so both UIs send the same thing.
const gf = require('../generation-form.cjs');
const f = require('./format.cjs');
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

function zoneFor(destination) {
  const d = String(destination ?? '').trim().toLowerCase();
  if (!d) return null;
  return CITY_ZONES.find(([names]) => names.some(n => d.includes(n)))?.[1] ?? null;
}

const INTERESTS = [
  ['history', 'تاريخ'], ['culture', 'ثقافة'], ['art', 'فن'], ['nature', 'طبيعة'], ['food', 'طعام'], ['markets', 'أسواق'],
  ['shopping', 'تسوق'], ['family', 'عائلي'], ['local_experiences', 'تجارب محلية'], ['workshops', 'ورش'], ['sport', 'رياضة'],
].map(([value, label]) => ({value, label}));
const PACES = [{value: 'calm', label: 'هادئ', max: 2}, {value: 'balanced', label: 'متوازن', max: 3}, {value: 'full', label: 'مكثف', max: 5}];
const MAX_DAYS = 7;// generation-form rule today; #113 asks core to raise it.

const iso = ms => new Date(ms).toISOString().slice(0, 10);
function initialForm(now = Date.now()) {
  return {destination: '', startDate: iso(now + 14 * DAY), days: 3, basePlace: '', zone: null, mode: 'walk', start: '09:00', end: '20:00', interests: [], pace: 'balanced', consent: false};
}

// Zone: explicit choice wins; otherwise derived from the destination.
const zoneOf = form => form.zone ?? zoneFor(form.destination);

function endDate(form) {
  const t = Date.parse(form.startDate);
  return Number.isFinite(t) ? iso(t + (form.days - 1) * DAY) : '';
}

function buildRequest(form, requestId, now = Date.now()) {
  if (!form.consent) throw new Error('وافق على إرسال الوجهة والتواريخ والاهتمامات للبحث أولًا.');
  const zone = zoneOf(form);
  if (!zone) throw new Error('اختر البلد ليُحسب توقيت الوجهة.');
  if (!Number.isInteger(form.days) || form.days < 1 || form.days > MAX_DAYS) throw new Error(`عدد الأيام من 1 إلى ${MAX_DAYS}.`);
  const max = PACES.find(p => p.value === form.pace)?.max;
  const legacy = {destination: form.destination, startDate: form.startDate, endDate: endDate(form), basePlace: form.basePlace, zone, mode: form.mode, start: form.start, end: form.end, interests: form.interests, maxDailyActivities: max ? String(max) : '', minGap: '', fixed: form.fixed ?? []};
  return gf.buildGeneration(legacy, requestId, true, now);
}

// Validate before asking for a request id, so a form error costs no server call.
function check(form, now = Date.now()) {
  try { buildRequest(form, '00000000-0000-4000-8000-000000000000', now); return null; } catch (e) { return e.message; }
}

function dayTitle(day, i) {
  return `اليوم ${i + 1} · ${f.dayDate(day.date)}`;
}

function draftView(draft, now = Date.now()) {
  const model = draft.model;
  const names = new Map((model.candidates ?? []).map(c => [c.activityId, c.name]));
  const expired = draft.status !== 'itinerary_saved' && Date.parse(draft.expiresAt) <= now;
  const days = model.days.map((d, i) => {
    const visits = d.items.filter(it => it.kind === 'activity' || it.kind === 'booking');
    return {
      dayId: d.id, title: dayTitle(d, i), empty: visits.length === 0,
      items: visits.map(it => ({id: it.id, time: f.clock(it.start), title: it.title, place: it.place !== it.title ? it.place : null, fixed: !!(it.fixed || it.protected)})),
    };
  });
  const c = draft.coverage;
  return {
    title: draft.trip?.destination ?? 'مسودة الرحلة',
    summary: `${c.scheduledActivities} نشاطًا في ${c.daysWithActivities} من ${c.totalDays} أيام`,
    days,
    issues: (draft.issues ?? []).map(x => x.message ?? x.code),
    withheld: (draft.withheld ?? []).map(w => `${names.get(w.activityId) ?? 'نشاط'}: ${w.reason}`),
    expired,
    canReview: !expired && draft.status === 'itinerary_draft' && draft.routeReviewAvailable === true,
    blockedNote: draft.routeReviewAvailable ? null : 'لا يمكن اعتماد هذه المسودة قبل معالجة الأيام الناقصة أو التعارضات أعلاه.',
    note: 'مسودة غير معتمدة: الأوقات تقديرية، والتوفر والأسعار غير مؤكدة، ولا حجز.',
  };
}

function generationError(e) {
  if (e?.offline) return 'لا اتصال؛ لم يُرسل الطلب.';
  if (e?.status === 404 || e?.status === 405) return 'توليد البرامج غير متاح على هذا الخادم بعد.';
  return e?.message || 'تعذر توليد المسودة.';
}

module.exports = {initialForm, buildRequest, check, endDate, zoneFor, zoneOf, draftView, generationError, ZONES, INTERESTS, PACES, MAX_DAYS};
