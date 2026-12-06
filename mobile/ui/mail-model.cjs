// Smart booking mail (#10, #184): mail connections, «وصلنا حجزك → صمّم الرحلة», and trip gaps.
// Contract (proposed): BookingInbox.connections/items[].extracted/tripSuggestion, MailConnection,
// TripGaps/GapOption, Preferences.homeBase. Suggestions open the provider; nothing is booked here.
const f = require('./format.cjs');
const nt = require('./new-trip-model.cjs');
const DAY = 86400000;
function ago(iso, now) {
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (min < 60) return `قبل ${min} دقيقة`;
  if (min < 1440) return `قبل ${Math.round(min / 60)} ساعة`;
  return `في ${f.shortDate(iso.slice(0, 10))}`;
}
const hours = m => (m < 60 ? `${m} دقيقة` : `${Math.floor(m / 60)} س${m % 60 ? ` و${m % 60} د` : ''}`);

const PROVIDERS = [{id: 'gmail', label: 'Gmail'}, {id: 'outlook', label: 'Outlook'}];
const CONN_STATUS = {connected: 'مربوط · قراءة رسائل السفر فقط', needs_reauth: 'انتهى الإذن؛ أعد الربط', disconnected: 'غير مربوط'};

// Mail connections are shown only when the server reports them (feature detection).
function connectionsView(inbox, now = Date.now()) {
  if (!Array.isArray(inbox?.connections)) return null;
  return PROVIDERS.map(p => {
    const c = inbox.connections.find(x => x.provider === p.id && x.status !== 'disconnected');
    if (!c) return {provider: p.id, label: p.label, connected: false, status: 'غير مربوط', action: `اربط ${p.label}`};
    return {
      provider: p.id, label: p.label, connected: c.status === 'connected', account: c.account,
      status: CONN_STATUS[c.status], synced: c.lastSyncAt ? `آخر مزامنة ${ago(c.lastSyncAt, now)}` : null,
      testing: c.mode === 'testing' ? 'وضع الاختبار: متاح لعدد محدود من الحسابات حتى تكتمل مراجعة المزوّد.' : null,
      action: c.status === 'needs_reauth' ? `أعد ربط ${p.label}` : null,
    };
  });
}

// «وصلنا حجزك»: bookings with a start suggestion that are not linked to a trip yet.
function arrivalsView(inbox) {
  return (inbox?.items ?? []).filter(i => i.status === 'pending_link' && i.tripSuggestion).map(i => ({
    id: i.id,
    title: i.kind === 'flight' ? 'وصلنا حجز طيرانك' : 'وصلنا حجز إقامتك',
    text: i.summary,
    review: i.extracted?.method === 'model_extraction' || (i.extracted?.unverifiedFields?.length ?? 0) > 0
      ? 'استخرجناه آليًا؛ راجع التواريخ قبل المتابعة.' : null,
    cta: 'صمّم الرحلة',
  }));
}

const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
// Pre-fills «رحلة جديدة»; the traveler still reviews and consents before generation.
function formFromSuggestion(s, now = Date.now()) {
  const days = Math.round((Date.parse(s.endDate) - Date.parse(s.startDate)) / DAY) + 1;
  return {
    ...nt.initialForm(now),
    destination: s.destination, startDate: s.startDate,
    days: Math.max(1, Math.min(nt.MAX_DAYS, days)),
    basePlace: s.basePlace ?? '', zone: s.zone ?? null,
    fixed: s.fixed.map(x => ({date: x.date, title: x.title, place: s.destination, start: hhmm(x.start), duration: String(x.duration)})),
    clipped: days > nt.MAX_DAYS ? `الحجز ${days} أيام؛ نصمم أول ${nt.MAX_DAYS} الآن.` : null,
    fromBooking: true,
  };
}

const GAP = {
  lodging_missing: 'لا مبيت محجوز',
  arrival_missing: 'لا حجز وصول',
  departure_missing: 'لا حجز مغادرة',
  night_without_lodging: 'ليلة بلا مبيت',
};
const LONG_DRIVE = 360;
const KIND = {hotel: 'فندق', flight: 'طيران', drive: 'بالسيارة'};
const money = p => `${new Intl.NumberFormat('ar-SA-u-nu-latn').format(p.amount)} ${p.currency === 'SAR' ? 'ريال' : p.currency}`;

function optionView(o, now) {
  const facts = [];
  if (o.price) facts.push(`نحو ${money(o.price)}`);
  if (Number.isInteger(o.driveMinutes)) facts.push(`القيادة ${hours(o.driveMinutes)}`);
  if (Number.isFinite(o.distanceKm)) facts.push(`${Math.round(o.distanceKm)} كم`);
  const age = Math.round((now - Date.parse(o.retrievedAt)) / 3600000);
  return {
    id: o.id, kind: KIND[o.kind], title: o.title, detail: o.detail, facts: facts.join(' · ') || null,
    source: `${o.source} · ${age < 1 ? 'تحقق قبل أقل من ساعة' : `تحقق قبل ${age} ساعة`}${o.price ? '؛ السعر قد يتغير' : ''}`,
    url: o.url, cta: o.kind === 'drive' ? 'افتح الطريق في الخرائط' : 'افتح لدى المزوّد',
    // Owner decision (#184): any distance is shown; long drives carry a warning instead of a cap.
    warning: o.kind === 'drive' && o.driveMinutes > LONG_DRIVE ? 'رحلة طويلة؛ خطّط لتوقف أو مبيت في الطريق.' : null,
  };
}

// dayId: show a gap on the day it concerns (trip-wide gaps on every day), not above every day.
function gapsView(gaps, now = Date.now(), dayId = null) {
  if (!gaps) return null;
  return gaps.items.filter(g => !dayId || g.dayIds.length === 0 || g.dayIds.includes(dayId)).map(g => ({id: g.id, title: GAP[g.kind] ?? 'ينقص الرحلة', detail: g.detail, options: g.options.map(o => optionView(o, now)), empty: g.options.length === 0 ? 'لا اقتراحات متاحة الآن.' : null}));
}

// Bookings that reached the inbox (#199/#203), newest first. The reported state is what the
// message says, not an independent confirmation.
const ITEM_STATUS = {pending_link: 'بانتظار الربط برحلة', linked: 'مربوط برحلة', unparsed: 'لم نفهمه؛ يحتاج مراجعة'};
const REPORTED = {reported_cancelled: 'الرسالة تذكر إلغاء الحجز', reported_pending: 'الرسالة تذكر أنه قيد الانتظار'};
function receivedView(inbox, limit = 5) {
  const items = (inbox?.items ?? []).filter(i => i.status !== 'dismissed');
  if (!items.length) return null;
  return {
    items: items.slice(0, limit).map(i => ({id: i.id, text: i.summary, status: ITEM_STATUS[i.status] ?? '', warn: REPORTED[i.reportedState] ?? null})),
    more: items.length > limit ? `و${items.length - limit} أخرى` : null,
  };
}

function homeBaseView(prefs) {
  if (!prefs || !('homeBase' in prefs)) return null;
  const h = prefs.homeBase;
  if (!h) return {value: 'غير محددة', hint: 'لنقترح الطيران أو القيادة إلى وجهتك.'};
  return {value: [h.city, h.airport, h.hasCar ? 'لديك سيارة' : null].filter(Boolean).join(' · '), hint: 'تحفظها بنفسك؛ لا نتتبع موقعك.'};
}

function mailError(e) {
  if (e?.status === 404 || e?.status === 405) return 'ربط البريد غير متاح على هذا الخادم بعد.';
  if (e?.offline) return 'لا اتصال؛ حاول لاحقًا.';
  return e?.message || 'تعذر إكمال العملية.';
}

module.exports = {connectionsView, arrivalsView, formFromSuggestion, gapsView, homeBaseView, receivedView, mailError, PROVIDERS};
