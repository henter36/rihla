// Smart booking mail (#10, #184): mail connections, «وصلنا حجزك → صمّم الرحلة», and trip gaps.
// Contract (proposed): BookingInbox.connections/items[].extracted/tripSuggestion, MailConnection,
// TripGaps/GapOption, Preferences.homeBase. Suggestions open the provider; nothing is booked here.
const f = require('./format.cjs');
const nt = require('./new-trip-model.cjs');
const DAY = 86400000;
function ago(iso, now) {
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (min < 60) return `قبل ${f.minutes(min, true)}`;
  if (min < 1440) return `قبل ${f.hours(Math.round(min / 60), true)}`;
  return `في ${f.shortDate(iso.slice(0, 10))}`;
}
function hours(m) {
  if (m < 60) return f.minutes(m);
  const rest = m % 60 ? ` و${m % 60} د` : '';
  return `${Math.floor(m / 60)} س${rest}`;
}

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
function canStartFromBooking(item) {
  return item.status === 'pending_link' && !item.duplicateOf && !!item.tripSuggestion &&
    item.reportedState !== 'reported_cancelled' && ['flight','lodging'].includes(item.kind);
}

function arrivalMatches(extracted, slot) {
  const time = extracted?.startTime;
  if (!Number.isInteger(time) || time < 0 || time >= 1440) return false;
  if (extracted?.unverifiedFields?.some(field => field === 'startTime' || field === 'startDate')) return false;
  return slot.date === extracted?.startDate && slot.start === hhmm(time);
}

function bookingForm(item, now = Date.now()) {
  if (!item || !canStartFromBooking(item)) return null;
  const form = formFromSuggestion(item.tripSuggestion, now);
  if (item.kind !== 'flight') return form;
  // Matching one arrival does not establish the time of another slot.
  form.fixed = form.fixed.map(slot => arrivalMatches(item.extracted, slot) ? slot : {...slot,reviewBookingTime:true});
  if (form.fixed.some(slot => slot.reviewBookingTime)) {
    form.timeReview = 'وقت الوصول غير متحقق. راجع الموعد المقترح في «مواعيد ثابتة» مع تذكرتك قبل المتابعة.';
  }
  return form;
}

function firstStartableArrival(cards) {
  return cards?.find(card => card.cta);
}

function arrivalsView(inbox) {
  return (inbox?.items ?? []).filter(item => canStartFromBooking(item)).map(i => ({
    id: i.id,
    title: i.kind === 'flight' ? 'وصلنا حجز طيرانك' : 'وصلنا حجز إقامتك',
    text: i.summary,
    review: i.extracted?.method === 'model_extraction' || (i.extracted?.unverifiedFields?.length ?? 0) > 0
      ? 'استخرجناه آليًا؛ راجع التواريخ قبل المتابعة.' : null,
    cta: 'صمّم الرحلة',
  }));
}

// A missing suggestion can also mean a conflict. Never derive planning
// eligibility from the extracted dates or use the message as display copy.
function partialFlight(item) {
  const e = item.extracted;
  const association = item.association;
  return reviewable(item) && !item.tripSuggestion && item.kind === 'flight' &&
    e.kind === 'flight' && e.endDate == null &&
    !['auto_linked_needs_review', 'duplicate'].includes(association?.state) &&
    !association?.issues?.includes('reported_cancelled');
}

function tripArrivalsView(inbox) {
  const cards = arrivalsView(inbox);
  for (const item of inbox?.items ?? []) {
    const e = item.extracted;
    if (!partialFlight(item)) continue;
    const date = f.fullDate(e.startDate);
    if (!date) continue;
    const time = e.startTime < 1440 && f.clock(e.startTime);
    const destination = [e.city, e.to].filter(Boolean).join(' · ');
    cards.push({
      id: item.id,
      title: destination ? `وصول إلى ${destination}` : 'بيانات الوصول',
      text: [date, time ? `${time} بالتوقيت المحلي` : 'وقت الوصول غير محدد'].join(' · '),
      review: 'تاريخ العودة غير محدد في هذه الرسالة. راجع التذكرة للتحقق من البيانات وحالة الحجز.',
      cta: null,
    });
  }
  return cards;
}

const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
// Pre-fills «رحلة جديدة»; the traveler still reviews and consents before generation.
// A booking longer than the design limit (#113): design its first MAX_DAYS days with their fixed
// appointments, and say exactly what is not covered yet. Nothing is dropped from the booking itself.
function formFromSuggestion(s, now = Date.now()) {
  const days = Math.round((Date.parse(s.endDate) - Date.parse(s.startDate)) / DAY) + 1;
  const designed = Math.max(1, Math.min(nt.MAX_DAYS, days));
  const lastDesigned = new Date(Date.parse(s.startDate) + (designed - 1) * DAY).toISOString().slice(0, 10);
  const inRange = s.fixed.filter(x => x.date <= lastDesigned), outside = s.fixed.filter(x => x.date > lastDesigned);
  // A day ends at 23:59, so an appointment reaching midnight (or beyond) fits no single day. It is
  // named for the traveler with its real time untouched, never shortened silently (#459 review).
  const inside = inRange.filter(x => x.start + x.duration < 1440), overnight = inRange.filter(x => x.start + x.duration >= 1440);
  const base = nt.initialForm(now);
  return {
    ...base,
    ...dayAround(base, inside),
    destination: s.destination, startDate: s.startDate,
    days: designed,
    basePlace: s.basePlace ?? '', zone: s.zone ?? null,
    fixed: inside.map(x => ({date: x.date, title: x.title, place: s.destination, start: hhmm(x.start), duration: String(x.duration)})),
    clipped: days > nt.MAX_DAYS ? clippedText(days, lastDesigned, s.endDate, outside) : null,
    overnight: overnight.length ? `يمتد إلى منتصف الليل أو بعده فلم نضفه إلى البرنامج، ويبقى في حجزك بوقته: ${namedDates(overnight)}.` : null,
    fromBooking: true,
  };
}
// The day opens before the earliest booked appointment and closes after the latest one (an evening
// show must not make the form invalid); never past midnight.
function dayAround(base, fixed) {
  const mins = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const start = Math.min(mins(base.start), ...fixed.map(x => x.start));
  const end = Math.max(mins(base.end), ...fixed.map(x => x.start + x.duration));
  return {start: hhmm(start), end: hhmm(end)};
}
const namedDates = list => list.map(x => '«' + x.title + '» ' + f.dayDate(x.date)).join('، ');
function clippedText(days, lastDesigned, endDate, outside) {
  const parts = [
    `الحجز ${f.daysCount(days)}؛ نصمم أول ${f.daysCount(nt.MAX_DAYS)} الآن حتى ${f.dayDate(lastDesigned)}.`,
    `الأيام بعده حتى ${f.dayDate(endDate)} لم تُصمَّم بعد، وتبقى في حجزك كما هي.`,
  ];
  if (outside.length) parts.push(`مواعيد ثابتة خارج هذا الجزء: ${namedDates(outside)}.`);
  return parts.join(' ');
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

function providerUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function retrievedTime(value) {
  if (typeof value !== 'string' || !f.shortDate(value.slice(0,10))) return Number.NaN;
  if (!/^T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value.slice(10))) return Number.NaN;
  return Date.parse(value);
}

function quoteAge(iso, elapsed) {
  if (elapsed >= DAY) return 'في '+f.shortDate(iso.slice(0,10))+' '+iso.slice(0,4);
  const age = Math.floor(elapsed / 3600000);
  return age < 1 ? 'قبل أقل من ساعة' : 'قبل ' + f.hours(age, true);
}

function quoteInfo(o, now) {
  const name = typeof o.source === 'string' ? o.source.trim() : '';
  const stamp = retrievedTime(o.retrievedAt);
  if (!name || !Number.isFinite(stamp) || stamp > now) {
    return {source:'تعذّر التحقق من المصدر أو وقت قراءة العرض.', price:null};
  }
  const when = quoteAge(o.retrievedAt,now-stamp);
  const p = o.price;
  const priced = Number.isFinite(p?.amount) && p.amount >= 0 && /^[A-Z]{3}$/.test(p.currency);
  return {source:name+' · تحقق '+when+(priced?'؛ السعر قد يتغير':''), price:priced ? money(p) : null};
}

function optionView(o, now) {
  const facts = [];
  const quote = quoteInfo(o, now);
  if (quote.price) facts.push(`نحو ${quote.price}`);
  if (Number.isInteger(o.driveMinutes)) facts.push(`القيادة ${hours(o.driveMinutes)}`);
  if (Number.isFinite(o.distanceKm)) facts.push(`${Math.round(o.distanceKm)} كم`);
  return {
    id: o.id, kind: KIND[o.kind], title: o.title, detail: o.detail, facts: facts.join(' · ') || null,
    source: quote.source,
    url: providerUrl(o.url), cta: o.kind === 'drive' ? 'افتح الطريق في الخرائط' : 'افتح لدى المزوّد',
    // Owner decision (#184): any distance is shown; long drives carry a warning instead of a cap.
    // The server may already say it in `detail` (#219): never repeat it.
    warning: o.kind === 'drive' && o.driveMinutes > LONG_DRIVE && !String(o.detail).includes('رحلة طويلة') ? 'رحلة طويلة؛ خطّط لتوقف أو مبيت في الطريق.' : null,
  };
}

// dayId: show a gap on the day it concerns (trip-wide gaps on every day), not above every day.
function validOption(o) {
  return o && Object.hasOwn(KIND,o.kind) && typeof o.title === 'string' && o.title.trim() &&
    (o.detail == null || typeof o.detail === 'string');
}

function gapCard(g, now) {
  const options = g.options.filter(option=>validOption(option))
    .map(o => optionView(o,now));
  return {id:g.id,title:GAP[g.kind],detail:g.detail,options,empty:options.length ? null : 'لا اقتراحات متاحة الآن.'};
}

function gapsView(gaps, now = Date.now(), dayId = null, tripId = null) {
  if (!Array.isArray(gaps?.items)) return null;
  if (tripId && (gaps.tripId !== tripId || !dayId)) return null;
  return gaps.items.filter(g => g && Object.hasOwn(GAP,g.kind) && typeof g.detail === 'string' &&
    Array.isArray(g.options) && Array.isArray(g.dayIds) && (!dayId || !g.dayIds.length || g.dayIds.includes(dayId)))
    .map(g => gapCard(g,now));
}

// Bookings that reached the inbox (#199/#203), newest first. The reported state is what the
// message says, not an independent confirmation.
const ITEM_STATUS = {pending_link: 'بانتظار الربط برحلة', linked: 'مربوط برحلة', unparsed: 'لم نفهمه؛ يحتاج مراجعة'};
// #310: the server found the same booking (provider and reference) already in a trip: never a second copy.
const DUPLICATE = 'مطابق لحجز مسجّل في رحلتك؛ لن يُضاف مرة ثانية';
const REPORTED = {reported_cancelled: 'الرسالة تذكر إلغاء الحجز', reported_pending: 'الرسالة تذكر أنه قيد الانتظار'};
// #401 (owner decision, 2026-12-08): a matching booking is linked automatically and shown as
// «يحتاج تأكيدًا». Confirming is the existing review; unlinking keeps the booking in the inbox and
// changes nothing at the provider. More than one matching trip: the traveler chooses.
const ISSUE = {
  reported_cancelled: 'الرسالة تذكر إلغاء الحجز',
  reservation_state_unverified: 'حالة الحجز غير مؤكدة في الرسالة',
  multiple_trips: 'يطابق أكثر من رحلة',
  schedule_conflict: 'يتعارض مع برنامج الرحلة',
  bound_trip_mismatch: 'لا يطابق تواريخ الرحلة المرتبطة بعنوان البريد',
  bound_trip_unavailable: 'الرحلة المرتبطة بعنوان البريد لم تعد متاحة',
};
function associationView(i, tripName = id => id) {
  const a = i.association;
  if (i.status !== 'pending_link' || a == null) return null;
  const names = (a.candidates ?? []).map(c => `«${tripName(c.tripId)}»`).join(' و');
  const issues = (a.issues ?? []).map(x => ISSUE[x]).filter(Boolean);
  if (a.state === 'auto_linked_needs_review') return {status: `رُبط تلقائيًا برحلة ${names} · يحتاج تأكيدًا`, issues, confirm: 'أكّد', unlink: 'افكّ الربط', choose: false};
  if (a.state === 'ambiguous_needs_review') return {status: `يطابق رحلات ${names}؛ اختر رحلته`, issues, confirm: 'اختر الرحلة', unlink: 'لا تربطه', choose: true};
  // Unlinking stops automatic linking only; the traveler can still link it by hand (#422 review).
  if (a.state === 'unlinked_by_traveler') return {status: 'فككتَ ربطه؛ لن نربطه تلقائيًا مرة أخرى', issues, confirm: 'اربطه يدويًا', unlink: null, choose: false};
  // No automatic link: the reasons stay visible (e.g. the trip bound to the address is gone).
  if (a.state === 'unmatched') return {status: 'لم نجد رحلة تطابقه تلقائيًا', issues, confirm: 'راجعه واربطه برحلة', unlink: null, choose: false};
  return null;
}
function receivedView(inbox, limit = 5, tripName = id => id) {
  const items = (inbox?.items ?? []).filter(i => i.status !== 'dismissed');
  if (!items.length) return null;
  return {
    items: items.slice(0, limit).map(i => {
      const a = i.duplicateOf ? null : associationView(i, tripName);
      return {id: i.id, text: i.summary, status: i.duplicateOf ? DUPLICATE : a?.status ?? ITEM_STATUS[i.status] ?? '', warn: REPORTED[i.reportedState] ?? null, issues: a?.issues ?? [], reviewable: reviewable(i), cta: a?.confirm ?? 'راجعه واربطه برحلة', unlink: a?.unlink ?? null};
    }),
    more: items.length > limit ? `و${items.length - limit} أخرى` : null,
  };
}

// «اربطه برحلة» (#220): the traveler confirms the displayed facts and picks a trip that fits them.
// This links the booking; it does not verify it with the provider or change the program.
function reviewable(i) {
  return i.status === 'pending_link' && !i.duplicateOf && ['flight', 'lodging'].includes(i.kind) && !!i.extracted && i.reportedState !== 'reported_cancelled';
}
function bookingReviewView(r) {
  const e = r.item.extracted;
  const facts = [
    ['النوع', e.kind === 'flight' ? 'طيران' : 'إقامة'],
    ['الاسم', e.title],
    ['المدينة', [e.city, e.country].filter(Boolean).join('، ')],
    [e.kind === 'flight' ? 'الوصول' : 'الدخول', [f.shortDate(e.startDate), Number.isInteger(e.startTime) ? f.clock(e.startTime) : null].filter(Boolean).join(' · ')],
    ...(e.endDate ? [[e.kind === 'flight' ? 'العودة' : 'الخروج', [f.shortDate(e.endDate), Number.isInteger(e.endTime) ? f.clock(e.endTime) : null].filter(Boolean).join(' · ')]] : []),
    ...(e.from && e.to ? [['المطاران', `${e.from} ← ${e.to}`]] : []),
    ...(e.travelers ? [['المسافرون', String(e.travelers)]] : []),
  ].map(([label, value]) => ({label, value}));
  return {
    title: 'راجع الحجز قبل ربطه',
    facts,
    method: e.method === 'model_extraction' ? 'استخرجناه آليًا من نص الرسالة؛ راجع كل حقل.' : 'من بيانات الحجز المضمّنة في الرسالة.',
    unverified: e.unverifiedFields.length ? `لم تذكر الرسالة: ${e.unverifiedFields.map(k => FIELD[k] ?? k).join('، ')}.` : null,
    trips: r.trips.map(t => ({value: t.id, label: `${t.destination ?? 'رحلة'} · ${f.dateRange(t.startDate, t.endDate)}`})),
    preselect: preselected(r),
    empty: r.trips.length ? null : 'لا رحلة لديك تتسع لتواريخ هذا الحجز. صمّم رحلة لها أولًا.',
    note: 'الربط يعني أنك راجعت هذه التفاصيل؛ لا يثبت الحجز لدى المزوّد ولا يغيّر برنامجك.',
  };
}
// The automatically linked trip is preselected; with several candidates the traveler chooses.
function preselected(r) {
  const a = r.item?.association;
  const auto = a?.state === 'auto_linked_needs_review' && a.candidates?.length === 1 ? a.candidates[0].tripId : null;
  const offered = id => id && r.trips.some(t => t.id === id) ? id : null;
  return offered(auto) ?? r.boundTripId ?? (r.trips.length === 1 ? r.trips[0].id : null);
}
function unlinkBody(r) {
  const a = r.item?.association;
  if (!['auto_linked_needs_review', 'ambiguous_needs_review'].includes(a?.state)) throw new Error('لا ارتباط تلقائي لفكّه.');
  return {associationRevision: a.associationRevision, reviewToken: r.reviewToken, confirm: true};
}
const UNLINKED = 'فُكّ الربط. بقي الحجز في صندوقك ولم يتغير شيء لدى المزوّد.';
const FIELD = {country: 'البلد', startTime: 'وقت البداية', endTime: 'وقت النهاية', travelers: 'عدد المسافرين', endDate: 'تاريخ العودة', from: 'مطار المغادرة', to: 'مطار الوصول', title: 'الاسم', city: 'المدينة', startDate: 'التاريخ', kind: 'النوع'};
function confirmBody(r, tripId) {
  const t = r.trips.find(x => x.id === tripId);
  if (!t) throw new Error('اختر الرحلة.');
  return {tripId, baseRevision: t.revision, reviewToken: r.reviewToken, confirm: true};
}

function homeBaseView(prefs) {
  if (!prefs || !('homeBase' in prefs)) return null;
  const h = prefs.homeBase;
  if (!h) return {value: 'غير محددة', hint: 'لنقترح الطيران أو القيادة إلى وجهتك.'};
  return {value: [h.city, h.airport, h.hasCar ? 'لديك سيارة' : null].filter(Boolean).join(' · '), hint: 'تحفظها بنفسك؛ لا نتتبع موقعك.'};
}

function mailError(e) {
  if (e?.status === 409) return 'تغيّر الحجز أو الرحلة؛ حدّثنا القائمة، راجعه من جديد.';
  if (e?.status === 404 || e?.status === 405) return 'هذه الميزة غير متاحة على هذا الخادم بعد.';
  if (e?.offline) return 'لا اتصال؛ حاول لاحقًا.';
  return e?.message || 'تعذر إكمال العملية.';
}

module.exports = {bookingForm, canStartFromBooking, associationView, unlinkBody, UNLINKED, connectionsView, firstStartableArrival, tripArrivalsView, arrivalsView, formFromSuggestion, gapsView, homeBaseView, receivedView, bookingReviewView, confirmBody, reviewable, mailError, PROVIDERS};
