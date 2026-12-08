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

// Fill every stop whose label was resolved; the shown names follow the stops.
function apply(route, found) {
  let selection = route.selection;
  const chosen = {...route.chosen};
  selection.days.forEach((d, di) => d.stops.forEach((s, si) => {
    const p = found.get(key(s.label));
    if (!p || (s.confirmed && s.placeId)) return;
    selection = changedStop(selection, di, si, p.placeId, true);
    chosen[`${di}:${si}`] = {label: s.label, placeId: p.placeId, name: p.name, address: p.address ?? null, auto: !!p.auto};
  }));
  return {...route, selection, chosen};
}

// What the traveler chose or accepted, kept for the next preparation of the same draft.
function remember(known, chosen) {
  const next = new Map(known);
  for (const c of Object.values(chosen ?? {})) if (c?.placeId && c.label) next.set(key(c.label), {placeId: c.placeId, name: c.name, address: c.address ?? null, auto: !!c.auto});
  return next;
}

// Review list: one line per distinct place, so a wrong match is visible before saving.
function placesView(route) {
  const seen = new Map();
  for (const c of Object.values(route?.chosen ?? {})) {
    if (!seen.has(c.placeId)) seen.set(c.placeId, {label: c.label, name: c.name, address: c.address ?? null, auto: !!c.auto});
  }
  return [...seen.values()];
}

// Template → selection with every resolvable place filled; missing labels are named.
async function prepare(route, locality, search, known = new Map()) {
  const {found, missing} = await resolve(pendingLabels(route.selection), locality, search, known);
  const next = apply(route, found);
  return {route: next, missing, known: remember(known, next.chosen)};
}

const quoted = l => '«' + l + '»';
const TEXT = {
  preparing: 'نجهّز أماكن المحطات ونراجع الانتقالات…',
  missing: labels => `لم نجد مكان ${labels.map(l => quoted(l)).join('، ')}؛ حدده من البحث وتبقى بقية الأماكن كما هي.`,
  review: 'اخترنا هذه الأماكن من الخرائط. تأكد أنها المقصودة؛ يمكنك تغيير أي منها قبل الحفظ.',
};

module.exports = {pendingLabels, resolve, apply, remember, placesView, prepare, TEXT};
