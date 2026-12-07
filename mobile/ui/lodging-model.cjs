// Multi-lodging in the new traveler UI (#308). Pure: the form, the request body the
// contract documents (LodgingPreviewRequest, #307), and what the preview shows.
// A lodging plan is the traveler's own plan, not a booking; the server decides.
const f = require('./format.cjs');

const DAY = 86400000;
const nights = n => f.arabicCount(n, {one: 'ليلة واحدة', two: 'ليلتان', few: k => `${k} ليالٍ`, many: k => `${k} ليلة`});
const gap = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const pad = n => String(n).padStart(2, '0');
const hhmm = m => (Number.isInteger(m) ? `${pad(Math.floor(m / 60))}:${pad(m % 60)}` : '');
const LAST_SLOT = 1440 - 15;// a planned check-in/out is a 15-minute slot

function parseTime(text) {
  const t = String(text ?? '').trim();
  if (t === '') return null;
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(t);
  return m ? Number(m[1]) * 60 + Number(m[2]) : undefined;
}
const blank = (id, checkInDate, checkOutDate) => ({id, name: '', place: '', checkInDate, checkOutDate, checkInTime: '', checkOutTime: '', fromMail: false});
const plannable = model => (model?.days?.length ?? 0) >= 2;
const first = model => model.days[0].date;
const last = model => model.days.at(-1).date;
function nextId(stays) {
  let n = 1;
  while (stays.some(s => s.id === `stay-${n}`)) n++;
  return `stay-${n}`;
}

// Mail lodging confirmations inside the trip fill their nights; the rest stay blank.
function fromMail(model, lodgings) {
  const start = first(model), end = last(model);
  const usable = (lodgings ?? [])
    .filter(l => l?.title && f.shortDate(l.startDate) && f.shortDate(l.endDate) && l.startDate < l.endDate && l.endDate > start && l.startDate < end)
    .map(l => ({...l, startDate: l.startDate < start ? start : l.startDate, endDate: l.endDate > end ? end : l.endDate}))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  const stays = [];
  let at = start;
  for (const l of usable) {
    if (l.startDate < at) continue;// overlaps an earlier one: the traveler decides
    if (l.startDate > at) stays.push(blank(nextId(stays), at, l.startDate));
    const title = String(l.title).trim().slice(0, 200);
    stays.push({...blank(nextId(stays), l.startDate, l.endDate), name: title, place: title, fromMail: true});
    at = l.endDate;
  }
  if (at < end) stays.push(blank(nextId(stays), at, end));
  return stays;
}

function initialStays(model, mailLodgings = []) {
  if (!plannable(model)) return [];
  if (model.lodgingPlan?.stays?.length) {
    return model.lodgingPlan.stays.map(s => ({id: s.id, name: s.name, place: s.place, checkInDate: s.checkInDate, checkOutDate: s.checkOutDate,
      checkInTime: hhmm(s.checkInMinute), checkOutTime: hhmm(s.checkOutMinute), fromMail: false}));
  }
  return fromMail(model, mailLodgings);
}

// Nights where a stay can be split: strictly inside it.
function splitDates(model, stay) {
  return model.days.filter(d => d.date > stay.checkInDate && d.date < stay.checkOutDate).map(d => ({date: d.date, label: f.shortDate(d.date)}));
}
function split(stays, index, date) {
  const s = stays[index];
  if (!s || date <= s.checkInDate || date >= s.checkOutDate) return stays;
  const next = blank(nextId(stays), date, s.checkOutDate);
  return [...stays.slice(0, index), {...s, checkOutDate: date, checkOutTime: ''}, next, ...stays.slice(index + 1)];
}
function merge(stays, index) {
  if (index < 0 || index >= stays.length - 1) return stays;
  return [...stays.slice(0, index), {...stays[index], checkOutDate: stays[index + 1].checkOutDate, checkOutTime: stays[index + 1].checkOutTime}, ...stays.slice(index + 2)];
}
function setField(stays, index, key, value) {
  return stays.map((s, i) => (i === index ? {...s, [key]: value, ...(key === 'name' ? {place: '', fromMail: false} : {})} : s));
}

// A search result fills the name and the place label together.
function pickPlace(stays, index, name) {
  return stays.map((s, i) => (i === index ? {...s, name, place: name, fromMail: false} : s));
}

function stayView(s, index, total) {
  const n = gap(s.checkInDate, s.checkOutDate);
  return {id: s.id, title: total > 1 ? `الإقامة ${index + 1}` : 'الإقامة', range: `${f.shortDate(s.checkInDate)} ← ${f.shortDate(s.checkOutDate)}`, nights: nights(n),
    fromMail: s.fromMail ? 'من حجز في بريدك — راجع الاسم' : null};
}
function formView(model, stays) {
  return {stays: stays.map((s, i) => ({...stayView(s, i, stays.length), splits: splitDates(model, s), canMerge: i < stays.length - 1})),
    total: nights(gap(first(model), last(model)))};
}

// Returns {body} ready for POST lodging-preview, or {error} in Arabic. No silent fixes.
function check(model, stays) {
  if (!plannable(model)) return {error: 'المبيت يحتاج رحلة من يومين على الأقل.'};
  if (!Number.isSafeInteger(model.revision) || !stays?.length) return {error: 'حدد مكان المبيت.'};
  let at = first(model);
  const out = [];
  for (const [i, s] of stays.entries()) {
    const label = stays.length > 1 ? `الإقامة ${i + 1}` : 'الإقامة';
    if (s.checkInDate !== at || s.checkOutDate <= s.checkInDate || !model.days.some(d => d.date === s.checkOutDate)) return {error: 'الإقامات يجب أن تتتابع دون فجوة.'};
    const name = s.name.trim(), place = (s.place.trim() || name);
    if (!name) return {error: `اكتب اسم المكان في ${label}.`};
    if (name.length > 200 || place.length > 300) return {error: `اسم المكان في ${label} طويل جدًا.`};
    const checkInMinute = parseTime(s.checkInTime), checkOutMinute = parseTime(s.checkOutTime);
    if (checkInMinute === undefined || checkOutMinute === undefined || checkInMinute > LAST_SLOT || checkOutMinute > LAST_SLOT) return {error: `اكتب الوقت في ${label} بصيغة 15:00، أو اتركه فارغًا.`};
    const prev = out.at(-1);
    if (prev && prev.checkOutMinute !== null && checkInMinute !== null && prev.checkOutMinute + 15 > checkInMinute) return {error: `الخروج من الإقامة ${i} يجب أن يسبق الدخول إلى الإقامة ${i + 1}.`};
    out.push({id: s.id, name, place, checkInDate: s.checkInDate, checkOutDate: s.checkOutDate, checkInMinute, checkOutMinute});
    at = s.checkOutDate;
  }
  if (at !== last(model)) return {error: 'حدد مكان المبيت لكل الليالي.'};
  return {body: {baseRevision: model.revision, stays: out}};
}

const ends = (start, end) => (start === end ? `تبدأ وتنتهي في ${start}` : `تبدأ من ${start} وتنتهي في ${end}`);

// Shown under the day summary: where this day starts and ends, by the stay's name.
function dayLine(model, dayId) {
  const stays = model?.lodgingPlan?.stays;
  const day = model?.days?.find(d => d.id === dayId);
  if (!stays?.length || !day) return null;
  const slept = stays.find(s => s.checkInDate < day.date && day.date <= s.checkOutDate);
  const sleeps = stays.find(s => s.checkInDate <= day.date && day.date < s.checkOutDate);
  return ends(slept?.name ?? day.startPlace, sleeps?.name ?? day.endPlace);
}

// The «المبيت» card at the top of the program.
function summary(model) {
  if (!plannable(model)) return null;
  const stays = model.lodgingPlan?.stays ?? [];
  if (!stays.length) return {empty: true, title: 'المبيت', text: 'لم تحدد أين تبيت بعد. حدده ليبدأ كل يوم وينتهي من مكانه.', cta: 'حدد المبيت'};
  return {empty: false, title: 'المبيت', lines: stays.map(s => `${s.name} · ${nights(gap(s.checkInDate, s.checkOutDate))} (${f.shortDate(s.checkInDate)} ← ${f.shortDate(s.checkOutDate)})`), cta: 'عدّل المبيت'};
}

const ISSUE = {
  OVERLAP: 'يتداخل موعد الدخول أو الخروج مع نشاط في هذا اليوم.',
  OUTSIDE_DAY: 'موعد الدخول أو الخروج خارج ساعات اليوم.',
};
function issueText(i) {
  return ISSUE[i.code] ?? 'يتعارض مع البرنامج في هذا اليوم.';
}

// What changes, day by day, before the traveler approves. Only affected days.
function previewView(preview) {
  if (preview?.status === 'lodging_unchanged') return {unchanged: true, message: 'لم يتغير شيء في المبيت.', days: [], issues: [], canAccept: false};
  const affected = new Set(preview?.affectedDays ?? []);
  const days = (preview?.days ?? []).filter(d => affected.has(d.dayId)).map(d => ({
    id: d.dayId, date: f.dayDate(d.date),
    before: ends(d.beforeStart, d.beforeEnd), after: ends(d.afterStart, d.afterEnd),
    slots: d.slots.map(x => `${x.title} · ${f.clock(x.start)}`),
  }));
  const issues = (preview?.issues ?? []).filter(i => i.blocking).map(i => ({id: `${i.day ?? i.dayId ?? ''}:${i.code}:${i.activityId ?? ''}`, text: issueText(i)}));
  return {unchanged: false, days, issues, canAccept: preview?.canAccept === true && issues.length === 0,
    note: 'هذه خطة مبيتك، وليست حجزًا. بعد الاعتماد تحتاج الانتقالات من أماكن المبيت إلى مراجعة.'};
}

function acceptBody(model, preview) {
  if (preview?.status !== 'lodging_plan_preview' || preview.canAccept !== true || preview.saved !== false || preview.providerMutation !== false) return null;
  if (preview.proposal?.baseRevision !== model.revision || typeof preview.previewId !== 'string') return null;
  return {previewId: preview.previewId, baseRevision: model.revision, acceptChange: true};
}

const ERRORS = {
  LODGING_REVISION_CONFLICT: 'تغيّر البرنامج منذ فتحت المبيت؛ أعد فتحه.',
  LODGING_PREVIEW_STALE: 'انتهت صلاحية المعاينة أو تغيّر البرنامج؛ راجع الأثر من جديد.',
  LODGING_FUTURE_TRIP_REQUIRED: 'لا يمكن تغيير المبيت بعد بدء الرحلة.',
  LODGING_ZONE_CHANGE_UNSUPPORTED: 'لا ندعم بعد إقامة تمتد بين منطقتين زمنيتين.',
  LODGING_NIGHTS_INVALID: 'الإقامات يجب أن تغطي كل الليالي متتابعة.',
  LODGING_STAY_INVALID: 'راجع اسم المكان في كل إقامة.',
  LODGING_TIME_INVALID: 'راجع أوقات الدخول والخروج.',
  LODGING_CHECKOUT_AFTER_CHECKIN: 'الخروج يجب أن يسبق الدخول إلى الإقامة التالية.',
  LODGING_PREVIEW_CAPACITY: 'الخادم مشغول؛ أعد المحاولة بعد قليل.',
  LODGING_PLAN_CONFLICT: 'المبيت يتعارض مع البرنامج؛ راجع الأوقات.',
};
function lodgingError(e) {
  return ERRORS[e?.code ?? e?.error] ?? (e?.status === 404 || e?.status === 405 ? 'تغيير المبيت غير متاح من الخادم بعد.' : 'تعذر حفظ المبيت.');
}

module.exports = {plannable, initialStays, fromMail, splitDates, split, merge, setField, pickPlace, formView, check, dayLine, summary, previewView, acceptBody, lodgingError, parseTime};
