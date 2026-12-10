// «خطة العودة» (#383, contract ReturnPlanPreview, proposed): a read-only estimate of when to leave the
// last stay for the departure airport (or for home), never a booking and never a change to the trip.
// Departure facts come from the traveler's linked flight or from what they type from their ticket;
// an arrival time is never read as a departure.
const SOURCE = {
  confirmed_linked_lodging: 'آخر فندق حجزته',
  planned_lodging: 'آخر إقامة خططتها',
  day_base: 'نقطة يومك الأخير',
  selected_place: 'مكان اخترته',
  current_location: 'موقعك الآن',
  linked_flight: 'من حجز الطيران',
  traveler_reported_flight: 'من بيانات تذكرتك',
  home_base: 'مدينتك',
};
const MODE = {car: 'سيارة', taxi: 'سيارة أجرة', walk: 'مشيًا', transit: 'نقل عام'};
const BUFFER = {airport: 'قبل الإقلاع في المطار', route: 'احتياط للطريق', car_return: 'لإعادة السيارة المستأجرة'};
const AIRPORT = /^[A-Z]{3}$/;

function isDepartureDay(model, dayId) {
  const days = model?.days ?? [];
  return days.length > 0 && days[days.length - 1].id === dayId;
}

function parts(iso, zone) {
  const f = new Intl.DateTimeFormat('en-CA', {timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
  const p = Object.fromEntries(f.formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  return {date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`};
}
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const dayLabel = date => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;

// Local time in the destination zone; the date is added whenever it is not the reference day,
// so a 02:00 flight after midnight never reads as the same evening.
function when(iso, zone, refDate) {
  if (!iso) return null;
  const p = parts(iso, zone);
  return p.date === refDate ? p.time : `${p.time} (${dayLabel(p.date)})`;
}

// The UTC offset of a zone at a wall-clock moment, so a typed ticket time becomes RFC3339.
function offsetMinutes(zone, utcMs) {
  const name = new Intl.DateTimeFormat('en-US', {timeZone: zone, timeZoneName: 'longOffset'}).formatToParts(new Date(utcMs)).find(p => p.type === 'timeZoneName').value;
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name);
  if (!m) return 0;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}
function zonedIso(date, time, zone) {
  const [h, min] = time.split(':').map(Number), [y, mo, d] = date.split('-').map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, min);
  let off = offsetMinutes(zone, wall);
  off = offsetMinutes(zone, wall - off * 60000);
  const sign = off < 0 ? '-' : '+', a = Math.abs(off);
  return `${date}T${time}:00${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}

function manualDeparture(form, zone) {
  const airport = String(form.airport ?? '').trim().toUpperCase();
  if (!AIRPORT.test(airport)) return {error: 'اكتب رمز المطار كما في تذكرتك، ثلاثة أحرف (مثال: IST).'};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date ?? '')) return {error: 'اختر يوم الإقلاع.'};
  const t = /^(\d{1,2}):(\d{2})$/.exec(String(form.time ?? '').trim());
  if (!t || Number(t[1]) > 23 || Number(t[2]) > 59) return {error: 'اختر وقت الإقلاع.'};
  const time = `${t[1].padStart(2, '0')}:${t[2]}`;
  return {value: {airport, departureAt: zonedIso(form.date, time, zone), zone}};
}

function request(model, choice = {}) {
  return {baseRevision: model.revision, ...choice};
}

// #476: «لا رحلة طيران» is an explicit ground return (returnKind:'ground'). It drops every flight
// field — booking, segment, typed departure, airport arrival — and cancels or changes no booking.
const GROUND_KEYS = ['origin', 'mode', 'routeBufferMinutes', 'carReturnBufferMinutes', 'requestedLeaveAt'];
function groundChoice(choice = {}) {
  const kept = Object.fromEntries(GROUND_KEYS.filter(k => choice[k] !== undefined).map(k => [k, choice[k]]));
  const destination = choice.destination?.kind === 'selected_place' ? choice.destination : {kind: 'home_base'};
  return {...kept, returnKind: 'ground', destination};
}

// #476: the departure the server read from the stored ticket, shown in the airport's own local time
// for the traveler to confirm. One tap sends exactly that departure; nothing is accepted without it.
const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
function departureReview(preview) {
  const r = preview?.departureReview;
  if (r?.reviewRequired !== true) return null;
  const d = r.manualDeparture;
  const facts = [d.airport, d.terminal ? `مبنى ${d.terminal}` : null, `${dayLabel(r.departureLocalDate)} الساعة ${hhmm(r.departureLocalMinute)}`].filter(Boolean);
  return {
    text: `من تذكرتك المحفوظة: ${facts.join(' · ')} بتوقيت المطار.`,
    note: 'راجعه كما في تذكرتك؛ لا نعتمده قبل موافقتك، وليس تأكيدًا من الناقل.',
    departure: {bookingItemId: r.bookingItemId, segmentId: r.segmentId, manualDeparture: d},
  };
}
function useTicket(choice, review) {
  return {...choice, ...review.departure};
}

// #476: candidate airports are a reading aid (names, not routing places). The traveler finds the
// airport's location and confirms it; the server checks the place, its type and the ticket.
function airportCandidates(preview) {
  return (preview?.airportCandidates ?? []).map(c => ({key: `${c.airport}|${c.ident}`, text: `${c.name} (${c.airport}) · ${[c.city, c.country].filter(Boolean).join('، ')}`}));
}
// #481: the traveler names the start or the ground destination from the place search, instead of
// asking again for a lodging or a home base that could not be resolved.
function originChoice(choice, placeId) {
  return typeof placeId === 'string' && placeId ? {...choice, origin: {kind: 'selected_place', placeId}} : null;
}
function groundDestination(choice, placeId) {
  return typeof placeId === 'string' && placeId ? {...groundChoice(choice), destination: {kind: 'selected_place', placeId}} : null;
}
// A flight the traveler types switches back from a ground return: the ground kind and any ground
// destination go, the start and the buffers stay.
function flightChoice(choice, manualDeparture) {
  const {returnKind, destination, ...rest} = choice;
  const keep = destination?.kind === 'selected_airport' ? {destination} : {};
  return {...rest, ...keep, manualDeparture};
}
// The modes the engine accepts; none is assumed. A choice is asked for again only when it changes.
const MODES = ['transit', 'taxi', 'car', 'walk'];
function modeChoice(choice, mode) {
  return MODES.includes(mode) ? {...choice, mode} : null;
}
function modeOptions(choice, preview) {
  const tried = preview?.status === 'route_unavailable' ? choice.mode : null;
  return MODES.map(m => ({value: m, label: MODE[m], current: choice.mode === m, failed: tried === m}));
}
const sameRequest = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// #481: one estimate on screen at a time. A new request marks the shown one as stale; a failure
// hides it; a reply to an older request is ignored.
function previewState(state, event) {
  // A changed program (#481): the old estimate belongs to an older revision, so it is dropped, not shown as stale.
  if (event.type === 'start' && event.drop) return {...state, seq: event.seq, preview: null, stale: false, error: ''};
  if (event.type === 'start') return {...state, seq: event.seq, stale: state.preview != null, error: ''};
  if (event.seq !== state.seq) return state;
  if (event.type === 'done') return {...state, preview: event.preview, stale: false, error: ''};
  return {...state, preview: null, stale: false, error: event.error};
}

function airportCode(preview) {
  return preview?.flight?.airport ?? preview?.departureReview?.manualDeparture?.airport ?? preview?.airportCandidates?.[0]?.airport ?? null;
}
// The candidates' city fills the search; the traveler can still change it. Never a guessed place.
function airportCity(preview) {
  return preview?.airportCandidates?.find(c => c.airport === airportCode(preview))?.city ?? '';
}
function airportChoice(choice, preview, placeId) {
  const airport = airportCode(preview);
  if (!AIRPORT.test(airport ?? '') || typeof placeId !== 'string' || !placeId) return null;
  const terminal = preview?.flight?.terminal ?? preview?.departureReview?.manualDeparture?.terminal ?? null;
  return {...choice, destination: {kind: 'selected_airport', placeId, airport, terminal, confirm: true}};
}

const ASK = {needs_departure_details: 'departure', choose_flight: 'flight', needs_origin: 'origin', needs_destination: 'destination'};
const STATUS_TEXT = {
  needs_departure_details: 'لا نعرف وقت إقلاع رحلة العودة. حدده كما في تذكرتك؛ لا نخمنه.',
  choose_flight: 'وجدنا أكثر من رحلة قد تكون رحلة عودتك. اختر رحلتك.',
  needs_origin: 'من أين ستخرج يوم المغادرة؟',
  needs_destination: 'إلى أين تعود؟ لا نفترض أن عندك رحلة طيران.',
  route_unavailable: 'تعذر حساب الطريق الآن. لم نكرر الطلب؛ حاول بعد قليل.',
  schedule_conflict: 'وقت الخروج يتعارض مع مواعيد في يومك. لم نغيّر شيئًا؛ راجعها.',
};

function view(preview, refDate) {
  const zone = preview.zone;
  const at = iso => when(iso, zone, refDate);
  const origin = preview.origin ? `${preview.origin.label} (${SOURCE[preview.origin.source] ?? ''})` : null;
  const destination = preview.destination ? `${preview.destination.label} (${SOURCE[preview.destination.source] ?? ''})` : null;
  const flight = preview.flight ? {
    text: [preview.flight.label, preview.flight.airport, preview.flight.departureAt ? `الإقلاع ${at(preview.flight.departureAt)}` : null, preview.flight.terminal ? `مبنى ${preview.flight.terminal}` : null].filter(Boolean).join(' · '),
    reported: preview.flight.evidence === 'traveler_reported',
  } : null;
  const base = {state: preview.status, ask: ASK[preview.status] ?? null, origin, destination, flight, note: preview.note,
    disclaimer: 'تقدير للمساعدة؛ ليس تأكيدًا من المطار أو الناقل، ولا حجزًا.'};
  if (preview.status !== 'ready_estimate') {
    // A known flight whose airport place is not settled is not «no flight» (#476).
    const airportOnly = preview.status === 'needs_destination' && AIRPORT.test(preview.flight?.airport ?? '');
    return {...base, text: airportOnly ? `نعرف رحلتك من ${preview.flight.airport}؛ بقي تحديد موقع المطار لنحسب الطريق إليه.` : STATUS_TEXT[preview.status] ?? 'لم نكمل الاقتراح.', choices: preview.flightChoices.map(c => ({key: `${c.bookingItemId}|${c.segmentId}`, bookingItemId: c.bookingItemId, segmentId: c.segmentId, text: [c.label, c.airport, c.departureAt ? at(c.departureAt) : 'وقت الإقلاع غير معروف'].filter(Boolean).join(' · ')})),
      conflicts: preview.conflicts.map(k => ({key: k.activityId, text: `${k.title}: ${k.reason}${k.protected ? ' (محمي، لا يتحرك)' : ''}`}))};
  }
  const target = preview.recommendedAirportArrivalAt ? ' لتصل ' + at(preview.recommendedAirportArrivalAt) : '';
  const from = preview.origin ? 'من ' + preview.origin.label + ' ' : '';
  return {...base,
    text: `اخرج ${from}الساعة ${at(preview.leaveAt)}${target}.`,
    options: preview.options.map((o, i) => ({key: `${o.mode}-${i}`, text: `${MODE[o.mode] ?? o.mode} · ${o.durationMinutes} دقيقة · تصل ${at(o.estimatedArrivalAt)}`, retrieved: `حُسب الطريق ${at(o.retrievedAt)} · ${o.source}`})),
    buffers: preview.buffers.map(b => ({kind: b.kind, minutes: b.minutes, adjustable: b.adjustable, text: `${b.minutes} دقيقة ${BUFFER[b.kind] ?? ''}`, source: b.source === 'policy' ? `سياسة موثقة: ${b.basis}` : `اقتراح يمكنك ضبطه: ${b.basis}`})),
    conflicts: [], choices: []};
}

// Changing a suggested buffer asks for a new estimate; a documented policy is never reduced.
function adjust(choice, preview, kind, delta) {
  const b = preview.buffers.find(x => x.kind === kind);
  if (!b?.adjustable) return null;
  const minutes = Math.max(0, b.minutes + delta);
  if (kind === 'route') return {...choice, routeBufferMinutes: minutes};
  if (kind === 'car_return') return {...choice, carReturnBufferMinutes: minutes};
  if (kind === 'airport' && preview.flight?.departureAt) {
    return {...choice, requestedAirportArrivalAt: new Date(Date.parse(preview.flight.departureAt) - minutes * 60000).toISOString().replace('.000Z', 'Z')};
  }
  return null;
}

function errorText(e) {
  if (e?.offline) return 'لا اتصال؛ لم يُرسل الطلب.';
  if (e?.status === 409) return 'تغيّرت رحلتك أو الحجز منذ فتح الصفحة. أعد فتح خطة العودة.';
  if (e?.status === 404 && e.code !== 'NOT_FOUND') return 'خطة العودة غير متاحة بعد في هذا الخادم.';
  if (e?.status === 404) return 'لم نجد الرحلة أو الحجز.';
  return 'تعذر اقتراح خطة العودة. حاول مرة أخرى.';
}

// #481: which ways forward a preview offers. A computed preview (an estimate, a conflict, or no
// route) can always change its start and mode; one without a flight can also take a typed flight or
// a named ground destination; a conflict on a flight can be tried as a ground return. Nothing is booked.
const COMPUTED = new Set(['ready_estimate', 'schedule_conflict', 'route_unavailable']);
function controls({choice = {}, preview = null, review = null, code = null, typing = false} = {}) {
  const state = preview?.status ?? null, ask = ASK[state] ?? null, computed = COMPUTED.has(state);
  const flight = preview?.flight ?? null;
  const ground = choice.returnKind === 'ground' || (computed && flight === null);
  return {
    modes: computed,
    retry: state === 'route_unavailable',
    changeOrigin: computed,
    groundDestination: computed ? ground : ask === 'destination' && !code && choice.returnKind === 'ground',
    toGround: choice.returnKind !== 'ground' && (ask === 'destination' || ask === 'departure' || (state === 'schedule_conflict' && flight !== null)),
    typeFlight: !review && !typing && ask !== 'departure' && (ground || (ask === 'destination' && !code)),
  };
}
module.exports = {controls, SOURCE, MODE, dayLabel, isDepartureDay, when, zonedIso, manualDeparture, request, groundChoice, departureReview, useTicket, airportCandidates, airportCode, airportCity, airportChoice, originChoice, groundDestination, flightChoice, MODES, modeChoice, modeOptions, sameRequest, previewState, view, adjust, errorText};
