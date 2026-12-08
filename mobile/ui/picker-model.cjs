// Pickers instead of typed times and dates (owner decision, 2026-12-08: the traveler reviews and
// approves, and does not type formats). Values stay the strings the forms already validate:
// "HH:MM" and "YYYY-MM-DD", so every existing check keeps working unchanged.
const pad = n => String(n).padStart(2, '0');
const STEPS = [0, 15, 30, 45];

function parseTime(v) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  return h <= 23 && min <= 59 ? {h, min} : null;
}
const timeText = (h, min) => `${pad(h)}:${pad(min)}`;

// Hours of the day; the minute steps plus the value's own minute (e.g. 16:40 from a booking).
function timeOptions(value) {
  const t = parseTime(value);
  const minutes = t && !STEPS.includes(t.min) ? [...STEPS, t.min].sort((a, b) => a - b) : STEPS;
  return {
    hour: t?.h ?? null, minute: t?.min ?? null,
    hours: Array.from({length: 24}, (_, h) => ({value: h, label: pad(h)})),
    minutes: minutes.map(m => ({value: m, label: pad(m)})),
  };
}
// Picking an hour first keeps the minute (or :00); picking a minute first needs an hour.
function withHour(value, h) { const t = parseTime(value); return timeText(h, t?.min ?? 0); }
function withMinute(value, min, fallbackHour = 9) { const t = parseTime(value); return timeText(t?.h ?? fallbackHour, min); }

const iso = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
// The traveler's own calendar day (device time zone), not UTC: just after midnight in Riyadh is
// still the previous day in UTC.
const localToday = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
// Every minute, for a time that is not on a quarter (a ticket at 16:40, a show at 00:05).
const ALL_MINUTES = Array.from({length: 60}, (_, m) => ({value: m, label: pad(m)}));
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const WEEK = ['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
function parseDate(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? ''))) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && iso(d) === v ? d : null;
}
// One month as weeks of 7 cells (Sunday first); days before min are disabled.
function monthView(year, month, {value = '', min = ''} = {}) {
  const first = new Date(Date.UTC(year, month, 1));
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells = Array.from({length: first.getUTCDay()}, () => null);
  for (let d = 1; d <= days; d++) {
    const date = iso(new Date(Date.UTC(year, month, d)));
    cells.push({date, day: d, selected: typeof value === 'string' && date === value, disabled: typeof min === 'string' && date.localeCompare(min) < 0});
  }
  while (cells.length % 7) cells.push(null);
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return {title: `${MONTHS[month]} ${year}`, week: WEEK, weeks};
}
function shiftMonth(year, month, delta) {
  const d = new Date(Date.UTC(year, month + delta, 1));
  return {year: d.getUTCFullYear(), month: d.getUTCMonth()};
}
function startMonth(value, today) {
  const d = parseDate(value) ?? parseDate(today) ?? new Date();
  return {year: d.getUTCFullYear(), month: d.getUTCMonth()};
}

module.exports = {localToday, ALL_MINUTES, parseTime, timeOptions, withHour, withMinute, parseDate, monthView, shiftMonth, startMonth, iso};
