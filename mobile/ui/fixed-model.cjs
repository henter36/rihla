// Fixed appointments when creating a trip (#309). The generation request already carries
// `fixedAppointments` (generation-form.cjs); this adds them by hand, before any server call.
// A fixed appointment is placed as given: Rihla never moves it (generation, «تأخرت», alternatives).
const f = require('./format.cjs');
const {parseTime} = require('../trip-presentation.cjs');

const DAY = 86400000;
const MAX = 20;// generation-form.cjs: «حد المواعيد 20»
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
  if (others.length >= MAX) return `حد المواعيد الثابتة ${MAX}.`;
  if (!a.title.trim() || a.title.trim().length > 200) return 'اكتب اسم الموعد.';
  if (!a.place.trim() || a.place.trim().length > 300) return 'اكتب مكان الموعد.';
  if (!tripDates(form).includes(a.date)) return 'اختر يومًا من أيام الرحلة.';
  const at = parseTime(a.start.trim()), duration = Number(a.duration);
  if (at === null) return 'اكتب الوقت بصيغة 16:30.';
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
  return {...form, fixed: (form.fixed ?? []).filter((_, i) => i !== index)};
}

// The list under «مواعيد ثابتة». An appointment left outside the trip after changing the dates
// is flagged, not silently dropped: the traveler removes it or changes the dates back.
function listView(form) {
  const dates = tripDates(form);
  const items = (form.fixed ?? []).map((a, i) => {
    const at = parseTime(a.start), end = at === null ? null : at + Number(a.duration);
    const day = dates.indexOf(a.date);
    return {key: `${a.date}-${a.start}-${i}`, index: i, title: a.title, place: a.place,
      when: `${day >= 0 ? `اليوم ${day + 1} · ` : ''}${f.shortDate(a.date)} · من ${a.start} إلى ${f.clock(end) ?? ''}`,
      outside: day < 0 ? 'خارج تواريخ الرحلة؛ احذفه أو عدّل التواريخ.' : null};
  });
  return {items, canAdd: items.length < MAX && dates.length > 0, note: 'لا يحرّكه رِحلة أبدًا: يُبنى اليوم حوله.'};
}

module.exports = {MAX, DURATIONS, tripDates, dayOptions, blank, check, add, remove, listView};
