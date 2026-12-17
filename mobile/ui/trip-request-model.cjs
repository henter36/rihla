// «ابدأ من أي شيء» — the request behind the start screen (#583).
// Reference: docs/ux/prototypes/unified-trip-start.html v1.1, chosen by the owner (13 Dec) as the
// basis of the start screen; GPT's final review (#583, 7665437848) is its acceptance criteria.
//
// One request, whatever the entry (destination, assistant, booking, inspiration, saved places,
// holiday). Only the destination is required; time is optional at four levels. Every value keeps
// its source. A booking is a fact, never a wish: a wish that disagrees is kept and shown as a
// conflict for the traveler to settle. Consent covers the exact values sent, not their categories.
// Pure functions: nothing here calls the network, a model or a provider.
const f = require('./format.cjs');

const DAY = 86400000;
const MAX_PARTY = 20;
const MAX_TEXT = 1000;
const SOURCES = ['typed', 'account', 'booking', 'assistant', 'suggestion', 'holiday', 'inspiration', 'saved', 'assumed'];
const SOURCE_LABEL = {
  typed: 'أدخلته', account: 'من حسابك', booking: 'من حجزك', assistant: 'مما كتبت', suggestion: 'من الاقتراحات',
  holiday: 'من الإجازة', inspiration: 'من الإلهام', saved: 'مما حفظته', assumed: 'افتراض: عدّله',
};
const WHEN_MODES = ['flex', 'month', 'holiday', 'dates'];
const PACES = ['calm', 'balanced', 'full'];
const SERVICES = ['hotel', 'flight', 'restaurant', 'activity'];

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validDate = s => typeof s === 'string' && ISO.test(s) && Number.isFinite(Date.parse(s + 'T00:00:00Z'));
const text = (s, max = 200) => (typeof s === 'string' ? s.trim().slice(0, max) : '');

function newRequest({id, now = Date.now(), entry = 'destination'} = {}) {
  if (typeof id !== 'string' || !id) throw new Error('معرّف الطلب مطلوب');
  return {v: 1, id, createdAt: now, revision: 0, entry, fields: {}, booking: null, detachedBookings: [], places: [], transcript: [], intent: {kind: 'plan'}, useAccount: true, accountSnapshot: null, consent: null};
}

const bump = (req, patch) => ({...req, ...patch, revision: req.revision + 1});

// A field holds {value, source}. Setting null clears it.
function setField(req, key, value, source = 'typed') {
  if (!SOURCES.includes(source)) throw new Error(`مصدر غير معروف: ${source}`);
  const fields = {...req.fields};
  if (value === null || value === undefined || value === '') delete fields[key];
  else fields[key] = {value: normalize(key, value), source};
  return bump(req, {fields});
}

function normalize(key, value) {
  switch (key) {
    case 'destination': case 'origin': return text(value);
    case 'adults': case 'children': {
      const n = Number(value);
      const lo = key === 'adults' ? 1 : 0;
      if (!Number.isInteger(n) || n < lo || n > MAX_PARTY) throw new Error(key === 'adults' ? `عدد البالغين من 1 إلى ${MAX_PARTY}.` : `عدد الأطفال من 0 إلى ${MAX_PARTY}.`);
      return n;
    }
    case 'ages': return (Array.isArray(value) ? value : []).slice(0, MAX_PARTY).map(a => (Number.isInteger(a) && a >= 0 && a <= 17 ? a : null));
    case 'when': return normalizeWhen(value);
    case 'pace': if (!PACES.includes(value)) throw new Error('إيقاع غير معروف'); return value;
    case 'noCar': return value === true;
    case 'budget': return text(value, 120);
    default: throw new Error(`حقل غير معروف: ${key}`);
  }
}

function normalizeWhen(w) {
  const mode = w?.mode;
  if (!WHEN_MODES.includes(mode)) throw new Error('نوع الموعد غير معروف');
  if (mode === 'flex') return {mode};
  if (mode === 'month') return {mode, month: text(w.month, 40) || null, length: text(w.length, 40) || null};
  if (mode === 'holiday') {
    const h = w.holiday;
    if (!h || !text(h.id, 60) || !text(h.name, 80) || !Number.isInteger(h.days) || h.days < 1) throw new Error('الإجازة ناقصة');
    return {mode, holiday: {id: h.id, name: h.name, days: h.days, start: validDate(h.start) ? h.start : null, end: validDate(h.end) ? h.end : null, source: text(h.source, 120) || null}};
  }
  // dates: one or both ends; never a default.
  const start = validDate(w.start) ? w.start : null, end = validDate(w.end) ? w.end : null;
  return {mode, start, end};
}

// Effective values: booking facts first, then what the traveler gave, then the account (with
// permission), then a marked assumption. The traveler's own value is never erased by a booking.
const FACT_KEYS = ['origin', 'adults', 'children', 'when'];
function value(req, key, account) {
  const b = req.booking, own = req.fields[key];
  if (b && FACT_KEYS.includes(key)) {
    const fact = bookingFact(b, key);
    if (fact !== undefined) return {value: fact, source: 'booking'};
  }
  if (own) return own;
  // A saved trip keeps the account values it used; a later account change does not alter it.
  const source = req.accountSnapshot ?? account;
  const acc = req.useAccount && source ? accountValue(source, key) : undefined;
  if (acc !== undefined) return {value: acc, source: 'account'};
  if (key === 'adults') return {value: 1, source: 'assumed'};
  if (key === 'children') return {value: 0, source: 'assumed'};
  if (key === 'when') return {value: {mode: 'flex'}, source: 'assumed'};
  return null;
}
function bookingFact(b, key) {
  if (key === 'origin') return b.from ?? undefined;
  if (key === 'adults') return Number.isInteger(b.adults) ? b.adults : undefined;
  if (key === 'children') return Number.isInteger(b.children) ? b.children : undefined;
  if (key === 'when') return b.start && b.end ? {mode: 'dates', start: b.start, end: b.end} : undefined;
  return undefined;
}
function accountValue(a, key) {
  if (key === 'origin') return a.origin || undefined;
  if (key === 'adults') return Number.isInteger(a.adults) ? a.adults : undefined;
  if (key === 'children') return Number.isInteger(a.children) ? a.children : undefined;
  if (key === 'ages') return Array.isArray(a.ages) && a.ages.length ? a.ages.slice() : undefined;
  return undefined;
}

const accountSubset = a => (a ? {origin: a.origin ?? null, adults: a.adults ?? null, children: a.children ?? null, ages: Array.isArray(a.ages) ? a.ages.slice() : []} : null);
function effective(req, account = null) {
  const out = {};
  for (const k of ['destination', 'origin', 'adults', 'children', 'ages', 'when', 'pace', 'noCar', 'budget']) out[k] = value(req, k, account);
  return out;
}

// Attaching a booking keeps every wish; disagreements become conflicts.
function attachBooking(req, booking) {
  if (!booking || typeof booking.id !== 'string' || !text(booking.city)) throw new Error('حجز غير صالح');
  const b = {id: booking.id, kind: booking.kind ?? 'flight', city: text(booking.city), country: text(booking.country) || null, from: text(booking.from) || null, returnFrom: text(booking.returnFrom) || null,
    start: validDate(booking.start) ? booking.start : null, end: validDate(booking.end) ? booking.end : null,
    adults: Number.isInteger(booking.adults) ? booking.adults : null, children: Number.isInteger(booking.children) ? booking.children : null};
  return bump(req, {booking: b});
}
// Detaching ends the link with this plan; the booking itself is untouched at its provider.
function detachBooking(req) {
  if (!req.booking) return req;
  return bump(req, {booking: null, detachedBookings: [...req.detachedBookings, {id: req.booking.id, note: 'فُصل عن الخطة؛ لم يُلغَ لدى المورد'}]});
}

const includesPlace = (wish, b) => [b.city, b.country].filter(Boolean).some(p => wish.includes(p));
function conflicts(req) {
  const b = req.booking;
  if (!b) return [];
  const out = [];
  const own = k => req.fields[k]?.value;
  const d = own('destination');
  if (d && !includesPlace(d, b)) out.push({key: 'destination', wish: d, fact: b.city});
  const w = own('when');
  if (w?.mode === 'dates' && ((w.start && b.start && w.start !== b.start) || (w.end && b.end && w.end !== b.end))) out.push({key: 'when', wish: w, fact: {start: b.start, end: b.end}});
  if (w && w.mode !== 'dates' && w.mode !== 'flex' && b.start) out.push({key: 'when', wish: w, fact: {start: b.start, end: b.end}});
  const o = own('origin');
  if (o && b.from && o !== b.from) out.push({key: 'origin', wish: o, fact: b.from});
  for (const k of ['adults', 'children']) {
    const x = own(k);
    if (x != null && b[k] != null && x !== b[k]) out.push({key: k, wish: x, fact: b[k]});
  }
  return out;
}
// 'fact' drops the wish; 'add' (destination only) adds the booked city to the wish.
function resolveConflict(req, key, choice) {
  const c = conflicts(req).find(x => x.key === key);
  if (!c) return req;
  if (choice === 'detach') return detachBooking(req);
  if (choice === 'add' && key === 'destination') return setField(req, 'destination', `${c.wish} و${c.fact}`, req.fields.destination.source);
  if (choice === 'fact') return setField(req, key, null);
  throw new Error('اختيار غير معروف');
}

// Time: dated only with two valid ends in order. One end, a month, a holiday or nothing is a
// flexible plan; the scheduler never receives an invented date.
function timing(req) {
  const w = value(req, 'when')?.value ?? {mode: 'flex'};
  if (w.mode === 'dates') return datesTiming(w);
  if (w.mode === 'holiday') return holidayTiming(w.holiday);
  if (w.mode === 'month') {
    const inMonth = w.month ? ' في ' + w.month : '';
    return {kind: 'flexible', anchor: 'month', month: w.month, length: w.length, text: (w.length || 'مدة مرنة') + inMonth};
  }
  return {kind: 'flexible', anchor: 'none', text: 'موعد مرن'};
}
function datesTiming(w) {
  if (w.start && w.end) {
    const nights = Math.round((Date.parse(w.end) - Date.parse(w.start)) / DAY);
    if (nights < 0) return {kind: 'invalid', error: 'العودة قبل الانطلاق.'};
    return {kind: 'dated', start: w.start, end: w.end, nights, days: nights + 1, text: datedText(w.start, w.end, nights)};
  }
  if (w.start) return {kind: 'flexible', anchor: 'start', start: w.start, end: null, text: `من ${f.shortDate(w.start)}، والمدة مرنة`};
  if (w.end) return {kind: 'flexible', anchor: 'end', start: null, end: w.end, text: `العودة ${f.shortDate(w.end)}، والبداية مرنة`};
  return {kind: 'flexible', anchor: 'none', text: 'موعد مرن'};
}
// #614: a holiday is a window to travel within, never a pair of travel dates. Its bounds,
// when known, are shown and sent as the window; dated only if the traveller picks dates.
function holidayTiming(h) {
  if (h.start && h.end && Date.parse(h.end) < Date.parse(h.start)) return {kind: 'invalid', error: 'نهاية الإجازة قبل بدايتها.'};
  let bounds = '';
  if (h.start && h.end) bounds = ` (${f.shortDate(h.start)} – ${f.shortDate(h.end)})`;
  else if (h.start) bounds = ` (من ${f.shortDate(h.start)})`;
  else if (h.end) bounds = ` (حتى ${f.shortDate(h.end)})`;
  return {kind: 'flexible', anchor: 'holiday', holiday: h, text: `${h.name}${bounds} · ${f.daysCount(h.days)}`};
}
const nightsText = n => f.arabicCount(n, {zero: 'دون مبيت', one: 'ليلة واحدة', two: 'ليلتان', few: k => `${k} ليالٍ`, many: k => `${k} ليلة`});
function datedText(a, b, nights) {
  if (nights === 0) return `${f.shortDate(a)} · يوم واحد`;
  return `${f.shortDate(a)} – ${f.shortDate(b)} · ${f.daysCount(nights + 1)} و${nightsText(nights)}`;
}

function partyText(adults, children, ages = []) {
  const A = f.arabicCount(adults, {one: 'بالغ', two: 'بالغان', few: k => `${k} بالغين`, many: k => `${k} بالغًا`});
  const C = children ? ' ' + f.arabicCount(children, {one: 'وطفل', two: 'وطفلان', few: k => `و${k} أطفال`, many: k => `و${k} طفلًا`}) : '';
  const known = (ages ?? []).slice(0, children).filter(a => a != null);
  if (!children || !known.length) return A + C;
  const unit = known.length === 1 ? ' سنوات' : '';
  return `${A}${C} (${known.join('، ')}${unit})`;
}

// «فهمنا طلبك هكذا»: one line, each part with its source.
function understanding(req, account = null) {
  const e = effective(req, account);
  const t = timing(req);
  const ages = e.ages?.value ?? [];
  const extras = [];
  if (e.pace) extras.push({calm: 'على مهل', balanced: 'متوازن', full: 'مكثف'}[e.pace.value]);
  if (e.noCar?.value) extras.push('بلا سيارة');
  if (req.places.length) extras.push(f.arabicCount(req.places.length, {one: 'مكان مختار', two: 'مكانان مختاران', few: k => k + ' أماكن مختارة', many: k => k + ' مكانًا مختارًا'}));
  if (req.booking) extras.push('حول حجزك المحمي');
  const part = (key, shown, entry) => ({key, text: shown, source: entry ? SOURCE_LABEL[entry.source] : null, missing: !entry});
  return {
    origin: part('origin', e.origin?.value || 'مدينتك؟', e.origin),
    destination: part('destination', e.destination?.value || 'أين؟', e.destination),
    when: {key: 'when', text: t.kind === 'invalid' ? t.error : t.text, source: SOURCE_LABEL[value(req, 'when', account)?.source] ?? null, missing: false},
    party: part('party', partyText(e.adults.value, e.children.value, ages), e.adults.source === 'assumed' ? null : e.adults),
    extras,
  };
}

// Consent covers the exact values sent and the permission scope. Any change to a sent value, or a
// new kind of data, needs consent again. Exploration without personal data needs none.
function payload(req, account = null) {
  const e = effective(req, account);
  const p = {
    destination: e.destination?.value ?? null, when: e.when?.value ?? null, adults: e.adults.value, children: e.children.value, ages: e.ages?.value ?? [],
    origin: e.origin?.value ?? null, pace: e.pace?.value ?? null, noCar: e.noCar?.value ?? false, budget: e.budget?.value ?? null,
    places: req.places.slice(), booking: req.booking ? {...req.booking} : null, assistantText: req.transcript.filter(m => m.role === 'traveler').map(m => m.text),
    accountUsed: !!(req.useAccount && (req.accountSnapshot ?? account)),
  };
  return p;
}
function scope(p) {
  const s = ['destination', 'party'];
  if (p.when && p.when.mode !== 'flex') s.push('when');
  if (p.origin) s.push('origin');
  if (p.ages.some(a => a != null)) s.push('ages');
  if (p.pace || p.noCar) s.push('preferences');
  if (p.budget) s.push('budget');
  if (p.places.length) s.push('places');
  if (p.booking) s.push('booking');
  if (p.assistantText.length) s.push('assistant_text');
  if (p.accountUsed) s.push('account');
  return s;
}
const SCOPE_LABEL = {destination: 'الوجهة', party: 'المسافرين', when: 'الموعد', origin: 'مدينة الانطلاق', ages: 'أعمار الأطفال', preferences: 'تفضيلات الرحلة', budget: 'الميزانية', places: 'الأماكن المختارة', booking: 'حجزي', assistant_text: 'ما كتبته للمساعد', account: 'معلوماتي المحفوظة'};
// FNV-1a over a canonical JSON: a fingerprint to compare, not a security boundary.
function canonical(x) {
  if (Array.isArray(x)) return '[' + x.map(v => canonical(v)).join(',') + ']';
  if (x && typeof x === 'object') return '{' + Object.keys(x).sort((a, b) => a.localeCompare(b)).map(k => JSON.stringify(k) + ':' + canonical(x[k])).join(',') + '}';
  return JSON.stringify(x ?? null);
}
function digest(x) {
  let h = 0x811c9dc5;
  for (const ch of canonical(x)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
function consentView(req, account = null) {
  const p = payload(req, account), s = scope(p), d = digest({p, s});
  const valid = req.consent?.digest === d;
  return {items: s.map(k => SCOPE_LABEL[k]), text: s.map(k => SCOPE_LABEL[k]).join('، '), valid, changed: !!req.consent && !valid};
}
function grantConsent(req, account = null, now = Date.now()) {
  const p = payload(req, account), s = scope(p);
  return {...req, consent: {digest: digest({p, s}), scope: s, at: now}};
}

// Assistant: messages accumulate; a new message changes only what it mentions. An explicit
// correction replaces; nothing said earlier is dropped silently. The parsing itself is the
// model's work in the product; this receives its structured result.
function applyAssistant(req, message, parsed = {}) {
  const said = text(message, MAX_TEXT);
  if (!said) return req;
  let next = bump(req, {transcript: [...req.transcript, {role: 'traveler', text: said}]});
  for (const [k, v] of Object.entries(parsed.fields ?? {})) {
    const own = next.fields[k];
    const correcting = (parsed.corrections ?? []).includes(k);
    // A value the traveler typed by hand is not overwritten by a passing mention, only by a correction.
    if (own && own.source === 'typed' && !correcting) continue;
    next = setField(next, k, v, 'assistant');
  }
  if (parsed.intent) next = {...next, intent: normalizeIntent(parsed.intent)};
  return next;
}
function normalizeIntent(i) {
  if (i?.kind === 'service') return {kind: 'service', service: SERVICES.includes(i.service) ? i.service : null, city: text(i.city) || null, date: validDate(i.date) ? i.date : null};
  if (i?.kind === 'discover') return {kind: 'discover'};
  return {kind: 'plan'};
}
// What the assistant still needs to ask, and only what changes the result.
function assistantAsks(req) {
  const i = req.intent;
  if (i.kind === 'service') {
    const ask = [];
    if (!i.service) ask.push('service');
    if (!i.city) ask.push('city');
    if (!i.date) ask.push('date');
    return {kind: 'service', ask, note: 'لا حجز ولا دفع دون تفويضك.'};
  }
  if (i.kind === 'discover') return {kind: 'discover', ask: []};
  return {kind: 'plan', ask: req.fields.destination || req.places.length ? [] : ['destination']};
}

// «استخدم معلوماتي المحفوظة لهذه الرحلة فقط»: off means nothing is read from the account.
function useAccount(req, on) { return bump(req, {useAccount: !!on}); }

function setPlaces(req, places, destination, source) {
  const list = (Array.isArray(places) ? places : []).map(p => text(p)).filter(Boolean);
  if (!list.length) throw new Error('اختر مكانًا واحدًا على الأقل.');
  return setField(bump(req, {places: list}), 'destination', destination, source);
}

// Ready to submit? The destination is the only required value (the plan entry; discovery and a
// single service ask for what they need instead).
// #607 (owner, 17 Dec): no consent tick in ordinary trip setup. Pressing the send button sends
// the current inputs; TripStart records that press with grantConsent just before sending.
function check(req, account = null) {
  const errors = [];
  if (req.intent.kind === 'plan' && !req.fields.destination && !req.places.length) errors.push({key: 'destination', text: 'اكتب وجهة، أو اختر «لا أعرف أين».'});
  const t = timing(req);
  if (t.kind === 'invalid') errors.push({key: 'when', text: t.error});
  if (conflicts(req).length) errors.push({key: 'conflict', text: 'طلبك يتعارض مع حجزك؛ اختر ما يُعتمد.'});
  const warnings = [];
  if (t.kind === 'dated' && t.nights === 0) warnings.push('رحلة يوم واحد: نتحقق من إمكانها عند الإعداد.');
  return {ok: errors.length === 0, errors, warnings, kind: t.kind === 'dated' ? 'dated' : 'flexible'};
}

// Current contract (GenerationInput) accepts dated requests with lodging, timezone and mode only.
// A flexible plan, or a dated one without those, is not sent: it waits for the contract (#595, #596).
function toGenerationInput(req, account, {requestId, basePlace, zone, mode, start = 540, end = 1200, interests = []} = {}) {
  const c = check(req, account);
  if (!c.ok) return {ok: false, reason: 'invalid', errors: c.errors};
  const t = timing(req);
  if (t.kind !== 'dated') return {ok: false, reason: 'flexible_needs_contract', note: 'التصور المرن ينتظر عقد الخطة المرنة (#595، #596).'};
  const missing = [];
  if (!text(basePlace, 300)) missing.push('basePlace');
  if (!text(zone, 100)) missing.push('zone');
  if (!['walk', 'transit'].includes(mode)) missing.push('mode');
  if (missing.length) return {ok: false, reason: 'contract_requires', missing, note: 'العقد الحالي يشترط المبيت والمنطقة الزمنية والوسيلة؛ اقتراحها بالنموذج ينتظر #595/#596.'};
  const e = effective(req, account);
  return {ok: true, body: {
    requestId, destination: e.destination?.value || req.places.join('، '), startDate: t.start, endDate: t.end,
    travelers: {adults: e.adults.value, children: e.children.value},
    planning: {basePlace: text(basePlace, 300), zone: text(zone, 100), mode, start, end},
    activityPreferences: {interests: interests.slice()}, fixedAppointments: [], consent: true,
  }};
}

// «رحلاتي»: a trip is its own id (never its destination). The snapshot freezes the request and
// the values used from the account, so a later account change does not alter a saved trip; resuming
// reads the snapshot and never starts a new generation.
function saveTrip(trips, req, account = null, {result = null, now = Date.now(), as = 'update', newId} = {}) {
  const list = Array.isArray(trips) ? trips.slice() : [];
  const id = as === 'copy' ? newId : req.id;
  if (typeof id !== 'string' || !id) throw new Error('معرّف الرحلة مطلوب');
  const t = timing(req);
  const snap = {
    id, requestId: req.id, savedAt: now, version: (list.find(x => x.id === id)?.version ?? 0) + 1,
    kind: t.kind === 'dated' ? 'dated' : 'flexible', title: effective(req, account).destination?.value || 'رحلة',
    request: JSON.parse(JSON.stringify({...req, id: as === 'copy' ? newId : req.id, consent: null, accountSnapshot: req.useAccount ? (req.accountSnapshot ?? accountSubset(account)) : null})),
    used: payload(req, account), result,
  };
  const i = list.findIndex(x => x.id === id);
  if (i >= 0) list[i] = snap; else list.unshift(snap);
  return list;
}
function resumeTrip(trips, id) {
  const s = (trips ?? []).find(x => x.id === id);
  if (!s) return null;
  return {request: JSON.parse(JSON.stringify(s.request)), used: s.used, result: s.result, generate: false};
}

// The account, from saved preferences (#184): home city and usual travelers. Nothing is inferred.
function accountFromPrefs(prefs) {
  if (!prefs) return null;
  const t = prefs.travelers, h = prefs.homeBase;
  const a = {origin: text(h?.city) || null, adults: Number.isInteger(t?.adults) ? t.adults : null, children: Number.isInteger(t?.children) ? t.children : null, ages: []};
  return a.origin || a.adults != null ? a : null;
}

// While the current contract needs lodging, zone and mode, a dated request continues in the
// existing «رحلة جديدة» form with what the traveler already gave; nothing is asked twice.
function toNewTripForm(req, account, base, maxDays) {
  const t = timing(req);
  if (t.kind !== 'dated') return {ok: false, reason: 'flexible'};
  if (t.days > maxDays) return {ok: false, reason: 'too_long', text: `البرنامج المؤرخ حتى ${f.daysCount(maxDays)} الآن؛ قصّر المدة أو اتركها مرنة.`};
  const e = effective(req, account);
  return {ok: true, form: {...base, destination: e.destination?.value || req.places.join('، '), startDate: t.start, days: t.days, adults: e.adults.value, children: e.children.value}};
}

module.exports = {accountFromPrefs, toNewTripForm, MAX_PARTY, SOURCES, SOURCE_LABEL, SERVICES, newRequest, setField, effective, attachBooking, detachBooking, conflicts, resolveConflict,
  timing, partyText, understanding, payload, consentView, grantConsent, applyAssistant, assistantAsks, setPlaces, useAccount, check, toGenerationInput, saveTrip, resumeTrip};
