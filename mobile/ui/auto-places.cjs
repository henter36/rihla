// Places are prepared by Rihla, not searched by the traveler (owner decision, 2026-12-08):
// every stop without a place is searched once by its label and destination, the first
// result is proposed, and the traveler sees name and address in the review before saving.
// Nothing is saved before «احفظ الرحلة»; any proposed place can be changed by hand.
const places = require('../place-selection.cjs');
const {changedStop} = require('../trip-presentation.cjs');

const key = label => String(label ?? '').trim().toLowerCase();

// Unique labels of stops still without a place, in trip order.
function pendingLabels(selection) {
  const out = [];
  for (const d of selection.days) for (const s of d.stops) {
    if (!(s.confirmed && s.placeId) && !out.some(l => key(l) === key(s.label))) out.push(s.label);
  }
  return out;
}

// One search per new label; labels resolved earlier in this draft (known) are reused
// without a new search, so an accepted edit does not ask again for the other places.
async function resolve(labels, locality, search, known = new Map()) {
  const found = new Map(), missing = [];
  let searched = 0;
  for (const label of labels) {
    const prior = known.get(key(label));
    if (prior) { found.set(key(label), prior); continue; }
    if (!locality) { missing.push(label); continue; }
    try {
      searched++;
      const result = places.candidates(await search(places.placeQuery(label, locality)));
      const top = result.places[0];
      if (!top) { missing.push(label); continue; }
      places.selectPlace(result, top.placeId);
      found.set(key(label), {placeId: top.placeId, name: top.name, address: top.address, auto: true});
    } catch { missing.push(label); }
  }
  return {found, missing, searched};
}

// Memory of places for ONE draft (scope: request ID + destination). A stop is matched first by its
// own identity (day, stop ID, label); by label only when that label has exactly one place in this
// draft. A label tied to two different places is never decided automatically.
const norm = x => String(x ?? '').trim().toLowerCase();
function emptyKnown(scope = '') { return {scope, stops: new Map(), labels: new Map()}; }
function scoped(known, scope) {
  const same = known != null && known.scope === scope && known.stops instanceof Map;
  return same ? known : emptyKnown(scope);
}
const stopKey = (day, stop) => `${day.dayId}|${stop.id}|${norm(stop.label)}`;

function lookup(known, day, stop) {
  const exact = known.stops.get(stopKey(day, stop));
  if (exact) return {place: exact};
  const byLabel = known.labels.get(norm(stop.label));
  if (!byLabel || byLabel.size === 0) return {};
  if (byLabel.size > 1) return {ambiguous: true};
  return {place: [...byLabel.values()][0]};
}

// The label index is rebuilt from the stops' current places, so a place the traveler replaced
// everywhere does not linger and make the label look ambiguous.
function remember(known, route) {
  const stops = new Map(known.stops);
  for (const [k, c] of Object.entries(route?.chosen ?? {})) {
    if (c == null || !c.placeId || !c.label) continue;
    const [di, si] = k.split(':').map(Number);
    const day = route.selection.days[di], stop = day?.stops[si];
    if (!stop || stop.placeId !== c.placeId) continue;
    stops.set(stopKey(day, stop), {label: norm(c.label), placeId: c.placeId, name: c.name, address: c.address ?? null, auto: !!c.auto});
  }
  const labels = new Map();
  for (const p of stops.values()) labels.set(p.label, (labels.get(p.label) ?? new Map()).set(p.placeId, p));
  return {scope: known.scope, stops, labels};
}

function setStop(route, di, si, label, p) {
  return {
    ...route,
    selection: changedStop(route.selection, di, si, p.placeId, true),
    chosen: {...route.chosen, [`${di}:${si}`]: {label, placeId: p.placeId, name: p.name, address: p.address ?? null, auto: !!p.auto}},
  };
}

const validId = x => typeof x === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(x);
const candidate = c => c != null && validId(c.placeId) && typeof c.name === 'string' && c.name.trim() !== '';
// searchOutcome (#441, owner-approved contract): the server already searched this stop, so the app
// never searches it again on its own. Absent field: an older server, the earlier behavior.
const HELD = new Set(['saved', 'incomplete', 'no_matches', 'provider_failed', 'not_requested', 'deadline_deferred']);
function serverProposal(template, di, si) {
  const stop = template?.days?.[di]?.stops?.[si];
  const p = stop == null ? null : stop.proposedPlace;
  const outcome = stop?.searchOutcome;
  if (candidate(p) && p.match === 'matched' && outcome !== 'incomplete') return {place: {placeId: p.placeId, name: p.name, address: p.address ?? null, auto: true}};
  if (candidate(p) || serverOptions(stop).length) return {uncertain: true};
  if (HELD.has(outcome)) return {held: outcome};
  return {};
}
// The server's proposal and alternatives for a stop the traveler still has to choose.
function serverOptions(templateStop) {
  if (templateStop == null) return [];
  const list = [templateStop.proposedPlace, ...(Array.isArray(templateStop.alternatives) ? templateStop.alternatives : [])].filter(c => candidate(c));
  const seen = new Set();
  return list.filter(c => !seen.has(c.placeId) && seen.add(c.placeId)).map(c => ({placeId: c.placeId, name: c.name, address: c.address ?? null}));
}

// Template → selection with every place Rihla can stand behind filled. scope ties the memory to
// this draft and destination; a new trip or «ابدأ من جديد» starts a new scope.
async function prepare(route, locality, search, known = null, scope = norm(locality)) {
  let mem = scoped(known, scope), next = route;
  // Only the stops sent to search receive a search result: identity (day, stop, label), never
  // the label alone, so an uncertain, ambiguous or already-filled stop of the same name is untouched.
  const toSearch = [], ambiguous = [], searched = new Set(), held = [];
  next.selection.days.forEach((d, di) => d.stops.forEach((st, si) => {
    if (st.confirmed && st.placeId) return;
    // #401: the server's own preparation comes first. «matched» is proposed like a search result;
    // «uncertain» is never chosen here — the route step offers its alternatives as taps.
    const server = serverProposal(route.template, di, si);
    if (server.place) { next = setStop(next, di, si, st.label, server.place); return; }
    if (server.uncertain) {
      if (!ambiguous.includes(st.label)) ambiguous.push(st.label);
      return;
    }
    // A stop the server left open takes only the traveler's own explicit choice for this very stop
    // (#449 review): never a place by name from another stop, nor an automatic result.
    if (server.held) {
      const own = mem.stops.get(stopKey(d, st));
      if (own && !own.auto) next = setStop(next, di, si, st.label, own);
      else if (!held.some(h => h.label === st.label && h.outcome === server.held)) held.push({label: st.label, outcome: server.held});
      return;
    }
    const hit = lookup(mem, d, st);
    if (hit.place) next = setStop(next, di, si, st.label, hit.place);
    else if (hit.ambiguous) { if (!ambiguous.includes(st.label)) ambiguous.push(st.label); }
    else {
      searched.add(stopKey(d, st));
      if (!toSearch.some(l => norm(l) === norm(st.label))) toSearch.push(st.label);
    }
  }));
  const {found, missing} = await resolve(toSearch, locality, search);
  next.selection.days.forEach((d, di) => d.stops.forEach((st, si) => {
    if (!searched.has(stopKey(d, st))) return;
    const p = found.get(key(st.label));
    if (p) next = setStop(next, di, si, st.label, p);
  }));
  mem = remember(mem, next);
  const heldLabels = [...new Set(held.map(h => h.label))].filter(l => !ambiguous.includes(l));
  return {route: next, missing: [...missing, ...ambiguous, ...heldLabels], notFound: missing, ambiguous, held, known: mem};
}

// Review list: one line per distinct place; a label with two places is marked so both addresses
// are read before saving.
function placesView(route) {
  const seen = new Map(), perLabel = new Map();
  for (const c of Object.values(route?.chosen ?? {})) {
    if (!seen.has(c.placeId)) seen.set(c.placeId, {label: c.label, name: c.name, address: c.address ?? null, auto: !!c.auto});
    perLabel.set(norm(c.label), (perLabel.get(norm(c.label)) ?? new Set()).add(c.placeId));
  }
  return [...seen.values()].map(p => ({...p, conflict: perLabel.get(norm(p.label)).size > 1}));
}

const quoted = l => '«' + l + '»';
// What the route step says about the stops left open: not found vs. more than one possible place.
function noteFor(p) {
  const parts = [];
  if (p.notFound?.length) parts.push(TEXT.missing(p.notFound));
  if (p.ambiguous?.length) parts.push(`لـ${p.ambiguous.map(l => quoted(l)).join('، ')} أكثر من مكان محتمل؛ اختر المقصود.`);
  for (const [outcome, text] of Object.entries(HELD_TEXT)) {
    const labels = (p.held ?? []).filter(h => h.outcome === outcome).map(h => quoted(h.label));
    if (labels.length) parts.push(text(labels.join('، ')));
  }
  return parts.join(' ');
}
// Why a stop the server already searched is left to the traveler. «No result» is not «not there».
const HELD_TEXT = {
  no_matches: l => `لم يُرجع البحث نتيجة لـ${l}، وهذا لا يعني أنه غير موجود؛ ابحث عنه أو اختر مكانًا.`,
  provider_failed: l => `تعذر البحث عن ${l} لدى مزوّد الخرائط الآن؛ ابحث عنه بنفسك أو أعد المحاولة لاحقًا.`,
  deadline_deferred: l => `لم نكمل البحث عن ${l} في الوقت المتاح؛ ابحث عنه أو أعد المحاولة.`,
  not_requested: l => `لم نجد صيغة بحث مناسبة لـ${l}؛ حدده من البحث.`,
  incomplete: l => `نتائج ${l} ناقصة؛ حدده من البحث.`,
  saved: l => `${l} محفوظ سابقًا لكنه يحتاج تحديدًا من جديد.`,
};
const TEXT = {
  preparing: 'نجهّز أماكن المحطات ونراجع الانتقالات…',
  missing: labels => `لم نجد مكان ${labels.map(l => quoted(l)).join('، ')}؛ حدده من البحث وتبقى بقية الأماكن كما هي.`,
  review: 'اقترحنا هذه الأماكن من الخرائط حسب الاسم والوجهة. تأكد أنها المقصودة؛ يمكنك تغيير أي منها قبل الحفظ.',
  conflict: 'لهذا الاسم أكثر من مكان في رحلتك؛ تأكد من العنوان.',
  choose: 'لم نتأكد من هذا المكان؛ اختر المقصود:',
};

module.exports = {noteFor, pendingLabels, resolve, remember, placesView, prepare, emptyKnown, serverOptions, TEXT};
