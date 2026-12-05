// Offline read copy (issue #29). Pure: what is stored, how fresh it is, what is allowed.
// Stored only when the traveler opts in; holds the latest approved program and the
// minimum booking details. Never passports, visas, attachments or source documents.
const SNAPSHOT_VERSION = 1;

function minimalBooking(b) {
  return {id: b.id, provider: b.provider ?? null, reference: b.reference ?? null, title: b.title ?? null, dayId: b.dayId ?? b.day ?? null, start: Number.isInteger(b.start) ? b.start : null, duration: Number.isInteger(b.duration) ? b.duration : null, status: b.status ?? null};
}

// TripModel → stored copy: program kept, booking details minimised, nothing else added.
function minimalModel(model) {
  if (!model) return null;
  return {...model, bookings: (model.bookings ?? []).map(minimalBooking)};
}

function buildSnapshot({trips, actions, now, preferences, models, savedAt}) {
  return {
    version: SNAPSHOT_VERSION,
    savedAt,
    data: {
      trips: trips ?? {trips: []},
      actions: actions ?? null,
      now: now ?? null,
      preferences: preferences ?? null,
      models: Object.fromEntries(Object.entries(models ?? {}).map(([id, m]) => [id, minimalModel(m)])),
    },
  };
}

function readSnapshot(raw) {
  try {
    const s = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (s?.version !== SNAPSHOT_VERSION || !Number.isFinite(s.savedAt) || !s.data) return null;
    return s;
  } catch {
    return null;
  }
}

function count(n, one, two, few, many) {
  if (n === 1) return one;
  if (n === 2) return two;
  return n <= 10 ? `${n} ${few}` : `${n} ${many}`;
}

function freshness(savedAt, now) {
  const minutes = Math.max(0, Math.round((now - savedAt) / 60000));
  if (minutes < 1) return 'آخر مزامنة الآن';
  if (minutes < 60) return `آخر مزامنة منذ ${count(minutes, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة')}`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `آخر مزامنة منذ ${count(hours, 'ساعة', 'ساعتين', 'ساعات', 'ساعة')}`;
  return `آخر مزامنة منذ ${count(Math.round(hours / 24), 'يوم', 'يومين', 'أيام', 'يومًا')}`;
}

const OFFLINE_NOTE = 'وضع القراءة دون اتصال: لا تحديث للطقس أو حالة الحجز، ولا تعديلات حتى يعود الاتصال.';
const BLOCKED = 'غير متاح دون اتصال.';

module.exports = {SNAPSHOT_VERSION, buildSnapshot, readSnapshot, minimalModel, freshness, OFFLINE_NOTE, BLOCKED};
