// The app side of the flexible-plan contract (#598, #600: UnifiedTripRequestProposed and
// UnifiedFlexiblePlanProposed). Proposed only: nothing here calls the server. It builds the body
// the start screen will send once the operation exists, and the view of the plan it will show.
const tr = require('./trip-request-model.cjs');
const f = require('./format.cjs');
const rv = require('./reference-plan-view.cjs');

const KNOWN = new Set(['typed', 'account', 'booking', 'assistant', 'suggestion', 'holiday', 'inspiration', 'saved', 'assumed']);
const src = s => (KNOWN.has(s) ? s : 'unknown');
const entry = e => (e && e.value != null && e.value !== '' ? {value: e.value, source: src(e.source)} : {value: null, source: 'unknown'});
// A length chosen in words is a duration in days; a month without a year stays a season label.
const LENGTH_DAYS = {'نهاية أسبوع': 3, 'أسبوع': 7, 'أسبوعان': 14};

function timingBody(req) {
  const t = tr.timing(req);
  const out = {startDate: null, endDate: null, window: null, durationDays: null, season: null};
  if (t.kind === 'dated') return {...out, startDate: t.start, endDate: t.end, durationDays: t.days};
  if (t.anchor === 'start') return {...out, startDate: t.start};
  if (t.anchor === 'end') return {...out, endDate: t.end};
  if (t.anchor === 'holiday') {
    const h = t.holiday;
    // A holiday window is not a pair of travel dates; the server never fills dates from it.
    return {...out, window: {startDate: h.start ?? null, endDate: h.end ?? null, label: h.name, source: 'holiday'}, durationDays: h.days};
  }
  if (t.anchor === 'month') return {...out, season: t.month || null, durationDays: LENGTH_DAYS[t.length] ?? null};
  return out;
}

function partyBody(e) {
  const adults = e.adults.value, children = e.children.value;
  // One age per child; an unknown age is null (#602: CHILD_AGE_COUNT_MISMATCH).
  const known = e.ages?.value ?? [];
  const ages = Array.from({length: children}, (_, i) => (Number.isInteger(known[i]) ? known[i] : null));
  return {value: {adults, children, ages}, source: src(e.adults.source)};
}

// The request body. It needs valid consent: the authorization reference stands for it and is
// resolved by the server; it is not proof by itself.
function toUnifiedRequest(req, account, {requestId, draftId = null, tripId = null, baseRevision = null, authorizationRef}) {
  const c = tr.check(req, account);
  if (!c.ok) return {ok: false, errors: c.errors};
  // #607: no tick on screen; the press that sends is recorded on the request (grantConsent) and
  // must cover these exact values, so a body is never built for inputs the traveller did not send.
  if (!tr.consentView(req, account).valid) return {ok: false, errors: [{key: 'consent', text: 'لم تُرسل هذه البيانات بعد؛ اضغط «أعدّ رحلتي».'}]};
  if (typeof authorizationRef !== 'string' || !authorizationRef) return {ok: false, errors: [{key: 'consent', text: 'لا مرجع تفويض للموافقة.'}]};
  if ((tripId === null) !== (baseRevision === null)) throw new Error('tripId وbaseRevision معًا أو لا شيء');
  const e = tr.effective(req, account);
  const when = e.when;
  const origin = entry(e.origin);
  return {ok: true, body: {
    requestId, draftId, tripId, baseRevision, intent: req.intent.kind,
    context: {
      destination: entry(e.destination),
      origin,
      // The trip returns to the traveler's city (owner, 11 Dec); another return city is a later choice.
      returnCity: origin,
      party: partyBody(e),
      timingSource: when?.source === 'assumed' ? 'unknown' : src(when?.source),
      preferences: {pace: e.pace?.value ?? null, noCar: e.noCar ? e.noCar.value : null, budget: e.budget?.value || null},
      // Places chosen by name have no server reference yet; they travel in the messages, never as invented ids.
      selectedPlaceRefs: [],
      protectedBookingRefs: req.booking ? [req.booking.id] : [],
      fixedAppointmentRefs: [],
      messages: [
        ...req.transcript.filter(m => m.role === 'traveler').map(m => ({text: m.text})),
        ...(req.places.length ? [{text: `أماكن اخترتها: ${req.places.join('، ')}`}] : []),
      ],
    },
    timing: timingBody(req),
    authorizationRef,
  }};
}

const nightsText = n => f.arabicCount(n, {zero: 'دون مبيت', one: 'ليلة واحدة', two: 'ليلتان', few: k => `${k} ليالٍ`, many: k => `${k} ليلة`});
const CURRENCY = {SAR: 'ر.س'};
const money = n => Math.round(n).toLocaleString('en-US');
function costText(c) {
  if (!c) return null;
  const cur = CURRENCY[c.currency] ?? c.currency;
  const unit = c.unit === 'person' ? 'للفرد' : 'للمجموعة';
  const range = c.min === c.max ? `نحو ${money(c.min)}` : `نحو ${money(c.min)} – ${money(c.max)}`;
  return {text: `${range} ${cur} ${unit}`, basis: `أساس التقدير: ${c.basis}`};
}

// The flexible plan as the screen shows it: no dates, no availability, no booking; unknown stays unknown.
function flexiblePlanView(outcome) {
  if (outcome?.kind !== 'flexible' || !outcome.plan) return null;
  const p = outcome.plan;
  const byStop = new Map(p.stops.map(s => [s.id, []]));
  for (const x of p.experiences) byStop.get(x.stopId)?.push({title: x.title, reason: x.reason, sourced: x.sourceIds.length > 0});
  const nights = p.stops.reduce((n, s) => n + (Number.isInteger(s.suggestedNights) ? s.suggestedNights : 0), 0);
  const allNights = p.stops.every(s => Number.isInteger(s.suggestedNights));
  return {
    kind: 'flexible',
    length: p.suggestedDurationDays ? `${f.daysCount(p.suggestedDurationDays)} مقترحة` : 'المدة تُقترح لاحقًا',
    route: p.stops.map(s => (Number.isInteger(s.suggestedNights) ? `${s.city} · ${nightsText(s.suggestedNights)}` : s.city)),
    nights: allNights && p.stops.length ? nightsText(nights) : null,
    stops: p.stops.map(s => ({id: s.id, city: s.city, nights: Number.isInteger(s.suggestedNights) ? nightsText(s.suggestedNights) : 'الليالي غير محددة', reason: s.reason, experiences: byStop.get(s.id) ?? []})),
    period: p.suggestedPeriod ? `أنسب فترة: ${p.suggestedPeriod}` : null,
    cost: costText(p.estimatedCost),
    unknown: p.unknownCosts.length ? `غير مشمول في التقدير: ${p.unknownCosts.join('، ')}` : null,
    constraints: p.constraints.slice(),
    uncertainties: outcome.uncertainties.slice(),
    sources: outcome.sources.length,
    suggested: suggestedView(p.suggestedDates),
    program: programView(p.suggestedProgram),
    note: p.suggestedDates ? 'التواريخ والأسعار مقترحة وتقديرية: لا توفر مؤكد ولا حجز.' : 'خطة مرنة: لا تواريخ ولا توفر ولا أسعار مؤكدة، ولا حجز.',
    revision: outcome.revision,
  };
}

// v28 (owner, 14 Dec; contract #618): a destination without dates gets dates the model suggests.
// They are labelled as suggested with the model's reason, and never become the traveler's dates.
function suggestedView(d) {
  if (d?.source !== 'suggestion') return null;
  const range = f.dateRange(d.startDate, d.endDate);
  return range ? {label: 'تواريخ مقترحة', range, reason: d.reason, startDate: d.startDate, endDate: d.endDate} : null;
}
// The program on those dates: the whole journey (#596) carries its day plan; a day plan alone is shown as is.
function programView(program) {
  if (!program) return null;
  return rv.planView(program.referencePlan ?? program);
}

module.exports = {toUnifiedRequest, flexiblePlanView, suggestedView, LENGTH_DAYS};
