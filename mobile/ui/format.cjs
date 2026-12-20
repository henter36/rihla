// Arabic, human-readable formatting. No raw ISO strings, ids or English enums reach the UI.
const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const DAY_MS = 86400000;

function parse(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''));
  if (!m) return null;
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return t.getUTCMonth() === Number(m[2]) - 1 ? t : null;
}

// Arabic count agreement. forms: {zero?, one, two, few (3–10, takes n), many (11+, takes n)}.
function arabicCount(n, forms) {
  if (!Number.isInteger(n) || n < 0) return null;
  if (n === 0 && forms.zero) return forms.zero;
  if (n === 1) return forms.one;
  if (n === 2) return forms.two;
  if (n <= 10) return forms.few(n);
  return forms.many(n);
}

// «5 دقائق»، «11 دقيقة»، «دقيقتان»: counted units with the right agreement, in one place.
// oblique: the dual after a preposition or as an object («قبل ساعتين»، «يوفّر دقيقتين»).
const minutes = (n, oblique = false) => arabicCount(n, {zero: '0 دقيقة', one: 'دقيقة واحدة', two: oblique ? 'دقيقتين' : 'دقيقتان', few: k => `${k} دقائق`, many: k => `${k} دقيقة`});
const hours = (n, oblique = false) => arabicCount(n, {zero: '0 ساعة', one: 'ساعة واحدة', two: oblique ? 'ساعتين' : 'ساعتان', few: k => `${k} ساعات`, many: k => `${k} ساعة`});

function dayDate(iso) {
  const t = parse(iso);
  return t ? `${WEEKDAYS[t.getUTCDay()]} ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]}` : null;
}
function shortDate(iso) {
  const t = parse(iso);
  return t ? `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]}` : null;
}
// Explicit year for date selection, including trips that cross New Year.
function fullDate(iso) {
  const t = parse(iso);
  return t ? `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}` : null;
}
function monthYear(iso) {
  const t = parse(iso);
  return t ? `${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}` : null;
}
function dateRange(a, b) {
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return null;
  const sameMonth = x.getUTCFullYear() === y.getUTCFullYear() && x.getUTCMonth() === y.getUTCMonth();
  if (sameMonth) return `${x.getUTCDate()} – ${y.getUTCDate()} ${MONTHS[x.getUTCMonth()]}`;
  return `${shortDate(a)} – ${shortDate(b)}`;
}
function daysBetween(a, b) {
  const x = parse(a);
  const y = parse(b);
  return x && y ? Math.round((y - x) / DAY_MS) : null;
}
const daysCount = n => arabicCount(n, {zero: 'اليوم', one: 'يوم واحد', two: 'يومان', few: k => `${k} أيام`, many: k => `${k} يومًا`});
const inDays = n => arabicCount(n, {zero: 'اليوم', one: 'غدًا', two: 'بعد يومين', few: k => `بعد ${k} أيام`, many: k => `بعد ${k} يومًا`});
function tripLength(a, b) {
  const n = daysBetween(a, b);
  return n === null ? null : daysCount(n + 1);
}
function clock(minute) {
  if (!Number.isInteger(minute) || minute < 0 || minute > 1440) return null;
  const h = String(Math.floor(minute / 60) % 24).padStart(2, '0');
  const m = String(minute % 60).padStart(2, '0');
  return `${h}:${m}`;
}
const travelers = n => (n >= 1 ? arabicCount(n, {one: 'مسافر واحد', two: 'مسافران', few: k => `${k} مسافرين`, many: k => `${k} مسافرًا`}) : null);

module.exports = {arabicCount, minutes, hours, dayDate, shortDate, fullDate, monthYear, dateRange, daysBetween, daysCount, inDays, tripLength, clock, travelers};
