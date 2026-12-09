// Automatic, limited transition check (#312 iPhone, owner 2026-12-09). The server keeps the places
// and modes after approval but not the provider's durations (routeEvidencePersisted:false), so a
// saved program shows its transitions «بلا تحقق». On opening today or tomorrow, Rihla checks that
// day once per trip revision with the saved places as they are and shows the durations.
// Read-only: no place search, no mode switch, no approval; nothing is saved and nothing moves.
// Other days, and any day with a stop without a saved place, keep the «أعد حساب التنقل» button.
const rcm = require('./recheck-model.cjs');
const em = require('./edit-model.cjs');
const f = require('./format.cjs');

const DAY_MS = 86400000;
const nextDate = date => new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
const legsToCheck = day => day.items.filter(i => i.kind === 'transition' && i.from !== i.to && !i.verified
  && !['same_label_identity_unchecked', 'historical_transition_not_rechecked'].includes(i.status));

function autoCheckable(model, dayId, today) {
  const day = model?.days?.find(d => d.id === dayId);
  if (!day || typeof today !== 'string' || ![today, nextDate(today)].includes(day.date)) return false;
  return rcm.recheckable(model, dayId, today) && legsToCheck(day).length > 0;
}
// One check per trip, revision and day for the session: a new revision is a new program.
const checkKey = (tripId, model, dayId) => `${tripId}|${model.revision}|${dayId}`;

// Every stop already carries the place the traveler approved; otherwise Rihla would have to search.
function savedSelection(template) {
  const stops = (template?.days ?? []).flatMap(d => d.stops);
  const saved = s => typeof s.savedPlaceId === 'string' || typeof s.requiredPlaceId === 'string';
  return stops.length && stops.every(s => saved(s)) ? em.routeSelection(template) : null;
}

// api: propose(body), template(proposalId), review(proposalId, selection) — the edit endpoints.
async function runCheck(api, model, dayId) {
  const proposal = await api.propose(rcm.recheckRequest(model, dayId));
  if (rcm.moved(model, dayId, proposal).length) return {state: 'skipped'};
  const template = await api.template(proposal.id);
  const selection = savedSelection(template);
  if (!selection) return {state: 'skipped'};
  try {
    const result = await api.review(proposal.id, selection);
    const minutes = {};
    for (const l of result.legs ?? []) if (Number.isInteger(l.durationMinutes)) minutes[l.transitionId] = l.durationMinutes;
    return {state: 'done', minutes};
  } catch (e) {
    if (e?.body?.status === 'route_review_blocked') return {state: 'blocked'};
    throw e;
  }
}

const count = n => f.arabicCount(n, {one: 'انتقال واحد', two: 'انتقالان', few: k => `${k} انتقالات`, many: k => `${k} انتقالًا`});
const TEXT = {
  checking: 'نتحقق الآن من انتقالات اليوم بالأماكن والوسائل المحفوظة…',
  done: 'المدد تقدير من مزوّد الخرائط الآن، ولا تُحفظ؛ قد تتغير قبل الموعد.',
  partial: n => `${count(n)} لم يُتحقق منه؛ استخدم «أعد حساب التنقل».`,
  blocked: 'بعض انتقالات اليوم لا تتسع للوقت المتاح بالوسائل المحفوظة؛ راجعها بـ«أعد حساب التنقل».',
  failed: 'تعذر التحقق التلقائي من الانتقالات الآن؛ يمكنك المحاولة بـ«أعد حساب التنقل».',
};

// The day view with the check applied: durations on the checked legs and one line saying what it is.
function withCheck(view, check) {
  if (!check || view?.empty || check.state === 'skipped') return view;
  if (check.state === 'checking') return {...view, warning: TEXT.checking, warningTone: 'info'};
  if (check.state === 'blocked') return {...view, warning: TEXT.blocked, warningTone: 'warn'};
  if (check.state !== 'done') return {...view, warning: TEXT.failed, warningTone: 'warn'};
  const items = view.items.map(i => (i.type === 'leg' && Number.isInteger(check.minutes?.[i.id]) ? {...i, minutes: check.minutes[i.id], status: null} : i));
  const left = items.filter(i => i.type === 'leg' && i.status).length;
  return {...view, items, warning: left ? TEXT.partial(left) : TEXT.done, warningTone: left ? 'warn' : 'info'};
}

module.exports = {autoCheckable, checkKey, savedSelection, runCheck, withCheck, TEXT};
