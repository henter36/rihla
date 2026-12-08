// The traveler does not pick a transport mode to fix a conflict the server already solved
// (owner decision, 2026-12-08): when a reviewed leg does not fit and the server's comparison
// says the other mode fits, Rihla switches that leg and reviews again, then says what changed.
// Each leg is switched at most once; nothing is saved before the traveler's explicit approval.
const MODES = new Set(['walk', 'transit']);
const NAME = {walk: 'المشي', transit: 'النقل العام'};
const blocked = r => r?.status === 'route_review_blocked';

function switched(result, selection, tried) {
  const c = result?.modeComparison, alt = c?.alternative;
  if (!c || !alt || alt.fitsWindow !== true || alt.status !== 'provider_estimate') return null;
  if (!MODES.has(alt.mode) || alt.mode === c.selectedMode) return null;
  const key = `${c.dayId}|${c.transitionId}`;
  if (tried.has(key)) return null;
  let found = false;
  const days = selection.days.map(d => d.dayId !== c.dayId ? d : {...d, legs: d.legs.map(l => {
    if (l.transitionId !== c.transitionId || l.mode !== c.selectedMode) return l;
    found = true;
    return {...l, mode: alt.mode};
  })});
  return found ? {key, selection: {...selection, days}, change: {dayId: c.dayId, transitionId: c.transitionId, from: c.selectedMode, to: alt.mode}} : null;
}

// review(selection) → server result. A blocked result may come back or be thrown with .body.
// compareBlockedMode asks the server (route-review.mjs) to compare the other mode for the
// blocked leg; without it there is no comparison to act on. exhausted: the switch limit was
// reached while a fitting switch was still offered — said as such, not as «no solution».
async function reviewFitting(review, selection, max = 8) {
  const tried = new Set(), changes = [];
  let current = {...selection, compareBlockedMode: true};
  for (;;) {
    let result;
    try { result = await review(current); }
    catch (e) {
      if (!blocked(e?.body)) throw e;
      result = e.body;
    }
    const next = blocked(result) ? switched(result, current, tried) : null;
    const exhausted = !!next && tried.size >= max;
    if (!next || exhausted) return {result, selection: current, changes, exhausted};
    tried.add(next.key); changes.push(next.change); current = next.selection;
  }
}

function changeText(change, template) {
  const day = template?.days?.find(d => d.dayId === change.dayId);
  const leg = day?.legs?.find(l => l.transitionId === change.transitionId);
  const label = id => day?.stops?.find(s => s.id === id)?.label ?? id;
  const where = leg ? ` في «${label(leg.from)} ← ${label(leg.to)}»` : '';
  return `اخترنا ${NAME[change.to]} بدل ${NAME[change.from]}${where} لأن ${NAME[change.from]} لا يصل في الوقت.`;
}

const EXHAUSTED = n => `بدّلنا وسيلة ${n} انتقالات وما زال انتقال آخر يحتاج تبديلًا؛ راجعه من «عدّل الأماكن أو الوسائل».`;

module.exports = {reviewFitting, changeText, switched, EXHAUSTED};
