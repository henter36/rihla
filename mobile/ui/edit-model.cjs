// Move / remove an activity through a proposal (issue #35) and the route review that
// must approve it (#16). Contract: PrivateEditResult, RouteReviewTemplate,
// RouteReviewReady/Blocked, RouteReviewedSave. Nothing is saved before route-approve.
const f = require('./format.cjs');
// Selection building is shared with the legacy screens (same contract rules).
const tp = require('../trip-presentation.cjs');
const {changedStop} = tp;
const ap = require('./auto-places.cjs');

// A place the traveler confirmed in an approved review comes back as savedPlaceId (#127):
// it is pre-selected (the ID only; Google's name is not stored) and can be changed.
// requiredPlaceId (#175) is the confirmed overnight of an unaffected neighboring day: it takes
// priority, is pre-selected and locked, since any other place is refused by the server.
const isId = x => typeof x === 'string' && x !== '';
function routeSelection(template) {
  const s = tp.routeSelection(template);
  return {...s, days: s.days.map((d, di) => ({...d, stops: d.stops.map((st, si) => {
    const t = template.days[di].stops[si];
    const id = isId(t.requiredPlaceId) ? t.requiredPlaceId : t.savedPlaceId;
    return isId(id) ? {...st, placeId: id, confirmed: true} : st;
  })}))};
}
const LOCKED = {$start: 'نفس مبيت الليلة السابقة', $end: 'نفس مبيت الليلة التالية'};

const CODES = {
  EDIT_PROTECTED_ACTIVITY: 'هذا النشاط مثبّت أو محجوز أو مكتمل؛ لا يُنقل ولا يُحذف من هنا.',
  EDIT_REVISION_CONFLICT: 'تغيّر البرنامج بعد فتحه؛ أعد المحاولة من النسخة الجديدة.',
  ROUTE_PROPOSAL_STALE: 'تغيّر البرنامج بعد إعداد التعديل؛ ابدأ التعديل من جديد.',
  EDIT_ACTIVE_DAY_REQUIRED: 'هذا اليوم بدأ؛ عدّله من «تأخرت» في شاشة الآن.',
  ACTIVE_DAY_REPLAN_REQUIRED: 'هذا اليوم بدأ؛ عدّله من «تأخرت» في شاشة الآن.',
  EDIT_DAY_CAPACITY: 'لا يتسع اليوم المختار لهذا النشاط.',
  EDIT_SLOT_CONFLICT: 'لا يتسع النشاط في هذا الوقت دون المساس بموعد قائم.',
  EDIT_DATE_EVIDENCE_REQUIRED: 'لا نعرف أوقات هذا المكان في اليوم الآخر؛ لا يُنقل إليه قبل التحقق.',
  EDIT_ACTIVITY_NOT_FOUND: 'لم يعد هذا النشاط في البرنامج.',
  EDIT_DUPLICATE_ACTIVITY: 'هذا النشاط بالاسم والمكان نفسيهما موجود في الرحلة.',
  EDIT_ACTIVITY_INVALID: 'راجع الاسم والمكان والمدة.',
  EDIT_TIME_INVALID: 'اختر الوقت.',
  ROUTE_PLACE_CONFIRMATION_REQUIRED: 'أكّد كل محطة باختيار مكانها من نتائج البحث.',
  ROUTE_OVERNIGHT_BASE_MISMATCH: 'مكان المبيت في نهاية يوم يجب أن يطابق بداية اليوم التالي.',
  ROUTE_DEPARTURE_NOT_FUTURE: 'بعض الانتقالات وقتها مضى؛ لا تُراجع من هنا.',
  ROUTE_ARRIVAL_CONFLICT: 'لا يصل الانتقال قبل موعد النشاط التالي.',
  ROUTE_REVIEW_EXPIRED: 'انتهت صلاحية المراجعة؛ راجع الانتقالات مرة أخرى.',
  ROUTE_REVIEW_BUSY: 'مراجعة أخرى جارية؛ حاول بعد قليل.',
  ROUTE_REVIEW_CAPACITY: 'المراجعات مشغولة الآن؛ حاول بعد قليل.',
  ROUTE_REVIEW_BUDGET_EXCEEDED: 'الرحلة أطول من حد المراجعة الواحدة.',
  TRANSIT_DATE_OUT_OF_RANGE: 'النقل العام لا يُراجع لتواريخ بعيدة؛ اختر المشي أو راجع لاحقًا.',
  PROVIDER_ERROR: 'تعذر الحصول على تقدير المسار من المزود الآن؛ لم يتغير شيء. أعد المحاولة لاحقًا.',
  ROUTE_REVIEW_FAILED: 'تعذرت مراجعة الانتقالات؛ لم يتغير شيء.',
  ROUTE_SAVED_PLACE_OBSOLETE: 'مكان أكدته سابقًا لم يعد صالحًا لدى الخرائط (ربما أُغلق أو انتقل)؛ حدده من جديد.',
};
const MODE = {walk: 'مشي', transit: 'نقل عام'};
const ROLE = {$start: 'البداية', $end: 'المبيت'};
const SAVED = 'مؤكد سابقًا';

function issueText(issue) {
  return CODES[issue?.code] ?? issue?.message ?? 'تعذر تنفيذ التعديل.';
}

function editError(error) {
  if (error?.offline) return 'لا اتصال؛ لم يتغير شيء.';
  return CODES[error?.code] ?? (error?.message || 'تعذر تنفيذ التعديل.');
}

function dayLabel(model, dayId) {
  const i = (model?.days ?? []).findIndex(d => d.id === dayId);
  return i < 0 ? dayId : `اليوم ${i + 1}`;
}

function titleOf(model, activityId) {
  for (const d of model?.days ?? []) {
    const item = d.items.find(i => i.activityId === activityId || i.id === activityId);
    if (item) return item.title;
  }
  return 'النشاط';
}

// Titles come from the trip as it is now (a removed item is absent from the result's model).
function changeLine(c, model, after) {
  const known = titleOf(model, c.activityId);
  const t = `«${known === 'النشاط' ? titleOf(after, c.activityId) : known}»`;
  const at = p => `${dayLabel(model, p.dayId)} · ${f.clock(p.start)}`;
  if (c.kind === 'remove') return c.from ? `يُحذف ${t} من ${at(c.from)}` : `يُحذف ${t}`;
  if (c.kind === 'move' && c.from && c.to) return `${t} ينتقل من ${at(c.from)} إلى ${at(c.to)}`;
  if (c.kind === 'add' && c.to) return `يُضاف ${t} في ${at(c.to)}`;
  return `${t} يتغير`;
}

// edit_preview → impact before anything is reviewed; edit_conflict → reasons and other windows.
const MISSING = {PLACE_REQUIRED: 'المكان', DURATION_REQUIRED: 'المدة'};

function impactView(result, model) {
  if (result.status === 'edit_needs_input') {
    const what = (result.missing ?? []).map(m => MISSING[m] ?? m).join(' و');
    return {state: 'needs', text: `لا نضعه في البرنامج دون ${what}؛ لا نخمّنها. أكمِلها أو احفظه لاحقًا.`};
  }
  const issues = (result.issues ?? []).map(i => ({text: issueText(i), blocking: i.blocking === true}));
  if (result.status !== 'edit_preview') {
    return {
      state: 'conflict', issues,
      alternatives: (result.alternativeSlots ?? []).map(s => ({start: s.start, label: s.latestStart > s.start ? `بين ${f.clock(s.start)} و${f.clock(s.latestStart)}` : f.clock(s.start)})),
    };
  }
  const m = model?.days?.length ? model : (result.model ?? model);
  return {
    state: 'preview',
    proposalId: result.id ?? null,
    lines: result.changes.map(c => changeLine(c, m, result.model)),
    days: result.affectedDays.map(d => dayLabel(m, d)).join('، '),
    issues,
    note: result.note,
    canContinue: !!result.id && !issues.some(i => i.blocking),
  };
}

function chosenName({done, saved, picked}) {
  if (saved) return SAVED;
  if (!done) return null;
  return picked?.name ?? 'مكان مؤكد';
}

// Route review: Rihla fills each stop from the first search result (auto-places.cjs) and the
// traveler sees the places before saving; this step is for a place not found or changed by hand.
// model (optional) names days by their place in the trip: the template holds affected days only.
// «حدد مكان 28 محطة»: the count agrees with the number (genitive dual after «مكان»).
const stationsText = n => f.arabicCount(n, {one: 'محطة واحدة', two: 'محطتين', few: k => `${k} محطات`, many: k => `${k} محطة`});
function routeView(template, selection, chosen, model = null) {
  const labelOf = (d, id) => d.stops.find(s => s.id === id)?.label ?? id;
  const days = template.days.map((d, di) => ({
    dayId: d.dayId,
    title: `${model ? dayLabel(model, d.dayId) : `اليوم ${di + 1}`} · ${f.dayDate(d.date)}`,
    stops: d.stops.map((s, si) => {
      const sel = selection.days[di].stops[si];
      const key = `${di}:${si}`;
      const done = sel.confirmed && !!sel.placeId;
      const locked = done && isId(s.requiredPlaceId) && sel.placeId === s.requiredPlaceId;
      const saved = done && !locked && !chosen[key] && sel.placeId === s.savedPlaceId;
      const reuse = done ? null : Object.values(chosen).find(c => c.label === s.label) ?? null;
      return {
        key, day: di, index: si, label: s.label,
        options: done ? [] : ap.serverOptions(s),
        role: ROLE[s.id] ?? null,
        chosen: locked ? (LOCKED[s.id] ?? 'نفس مكان المبيت المؤكد') : chosenName({done, saved, picked: chosen[key]}),
        saved,
        locked,
        note: locked ? 'يطابق مبيت اليوم المجاور الذي لم يتغير؛ لتغييره عدّل ذلك اليوم.' : null,
        reuse: reuse && {placeId: reuse.placeId, name: reuse.name},
      };
    }),
    legs: d.legs.map((l, li) => ({
      day: di, index: li,
      text: `${labelOf(d, l.from)} ← ${labelOf(d, l.to)}`,
      window: `غادر ${f.clock(l.departure)} · صل قبل ${f.clock(l.deadline)}`,
      mode: selection.days[di].legs[li].mode,
    })),
  }));
  const confirmed = selection.days.every(d => d.stops.every(s => s.confirmed && s.placeId));
  const missing = selection.days.reduce((n, d) => n + d.stops.filter(s => !(s.confirmed && s.placeId)).length, 0);
  for (const d of days) d.modeSummary = modeSummary(d.legs);
  const total = selection.days.reduce((n, d) => n + d.stops.length, 0);
  let hint = 'كل المحطات لها أماكن. غيّر ما تريد ثم راجع الانتقالات.';
  if (missing === total) hint = 'حدد مكان كل محطة من نتائج البحث، أو اطلب الاقتراحات دفعة واحدة.';
  else if (missing) hint = `حدد مكان ${stationsText(missing)} فقط؛ بقية الأماكن جاهزة.`;
  return {days, ready: confirmed, missing, hint};
}

function modeSummary(legs) {
  const n = {walk: 0, transit: 0};
  for (const l of legs) n[l.mode] = (n[l.mode] ?? 0) + 1;
  if (!n.transit) return `مشي (${n.walk})`;
  if (!n.walk) return `نقل عام (${n.transit})`;
  return `مشي ${n.walk} · نقل عام ${n.transit}`;
}

// One explicit tap for every unconfirmed stop that carries the label of a place the traveler
// just chose (e.g. the hotel in 7 stops). Never applied without that tap.
function reuseGroups(view) {
  const groups = new Map();
  for (const d of view.days) for (const st of d.stops) {
    if (st.chosen || !st.reuse) continue;
    const g = groups.get(st.label) ?? {label: st.label, placeId: st.reuse.placeId, name: st.reuse.name, stops: []};
    g.stops.push({day: st.day, index: st.index, key: st.key});
    groups.set(st.label, g);
  }
  return [...groups.values()].filter(g => g.stops.length > 1).map(g => ({...g, text: `«${g.name}» لكل محطات «${g.label}» الباقية (${g.stops.length})`}));
}

function applyReuse(route, group) {
  let selection = route.selection;
  const chosen = {...route.chosen};
  for (const st of group.stops) {
    selection = changedStop(selection, st.day, st.index, group.placeId, true);
    chosen[st.key] = {label: group.label, placeId: group.placeId, name: group.name};
  }
  return {...route, selection, chosen};
}

function changedMode(selection, day, index, mode) {
  return {...selection, days: selection.days.map((d, i) => i !== day ? d : {...d, legs: d.legs.map((l, j) => j !== index ? l : {...l, mode})})};
}

// Legs grouped by day and named by their stops (from the template the selection was built on).
function reviewedDays(result, template, model) {
  return (template?.days ?? []).map((d, di) => {
    const label = id => d.stops.find(s => s.id === id)?.label ?? id;
    const named = new Map(d.legs.map(l => [l.transitionId, `${label(l.from)} ← ${label(l.to)}`]));
    const legs = result.legs.filter(l => l.dayId === d.dayId).map(l => ({
      key: l.transitionId,
      text: named.get(l.transitionId) ?? 'انتقال',
      detail: `${MODE[l.mode] ?? l.mode} ${l.durationMinutes} د · تصل ${f.clock(l.arrival)} قبل ${f.clock(l.deadline)} بهامش ${l.bufferMinutes} د`,
    }));
    return {dayId: d.dayId, title: `${model ? dayLabel(model, d.dayId) : `اليوم ${di + 1}`} · ${f.dayDate(d.date)}`, legs};
  }).filter(d => d.legs.length > 0);
}

function reviewView(result, template, model = null) {
  if (result.status === 'route_review_ready') {
    return {state: 'ready', reviewId: result.reviewId, days: reviewedDays(result, template, model), note: result.note};
  }
  const alt = result.modeComparison?.alternative;
  // Name the leg when the server points at one, so the traveler knows what to change.
  const legName = id => template?.days.flatMap(d => d.legs.map(l => ({l, d}))).find(x => x.l.transitionId === id);
  const stopLabel = i => template?.days.find(d => d.dayId === i.dayId)?.stops.find(s => s.id === i.stopId)?.label;
  const named = i => {
    if (i.code === 'ROUTE_SAVED_PLACE_OBSOLETE' && stopLabel(i)) return `${issueText(i)} («${stopLabel(i)}»)`;
    const hit = i.transitionId && legName(i.transitionId);
    if (!hit) return issueText(i);
    const label = s => hit.d.stops.find(x => x.id === s)?.label ?? s;
    return `${issueText(i)} (${label(hit.l.from)} ← ${label(hit.l.to)})`;
  };
  return {
    state: 'blocked',
    issues: (result.issues ?? []).map(named),
    obsolete: (result.issues ?? []).filter(i => i.code === 'ROUTE_SAVED_PLACE_OBSOLETE' && i.stopId).map(i => ({dayId: i.dayId, stopId: i.stopId})),
    suggestion: alt?.fitsWindow ? `بديل: ${MODE[alt.mode] ?? alt.mode} يصل ${f.clock(alt.arrival)}. غيّر الوسيلة ثم راجع مرة أخرى.` : null,
    repair: result.repair ? repairView(result.repair) : null,
  };
}

// Walking repair the server may offer with a blocked review (route-repair.mjs): shift flexible
// times, or swap two adjacent stops. Accepting edits the draft; the route is reviewed again.
function repairView(r) {
  const reorder = r.kind === 'station_reorder';
  const order = list => (list ?? []).map((a, i) => `${i + 1}. ${f.clock(a.start)} · ${a.title}`);
  return {
    title: reorder ? 'ترتيب بديل للمحطات' : 'تعديل التوقيت المقترح',
    need: `الوقت المخصص لهذا الانتقال ${r.previousAllocatedMinutes} دقيقة، والمشي يحتاج ${r.requiredMinutes} دقيقة. المواعيد الثابتة لا تتحرك.`,
    changes: (r.changes ?? []).map(c => `${c.title}: ${f.clock(c.from)} ← ${f.clock(c.to)}`),
    before: reorder ? order(r.beforeOrder) : [],
    after: reorder ? order(r.afterOrder) : [],
    warning: reorder && r.unreviewedLegs ? `${r.unreviewedLegs} انتقالات جديدة تحتاج مراجعة؛ لا ضمان أن يقصر المسار.` : null,
    cta: reorder ? 'أقبل الترتيب البديل' : 'أقبل تعديل التوقيت',
    afterNote: 'بعد القبول تعود لمراجعة الانتقالات؛ الأماكن التي أكدتها تبقى.',
  };
}

// After a repair, stops keep their confirmed place; carry the shown names to their new positions.
function carryChosen(selection, chosen) {
  const byPlace = new Map(Object.values(chosen ?? {}).map(c => [c.placeId, c]));
  const out = {};
  selection.days.forEach((d, di) => d.stops.forEach((s, si) => {
    const c = s.confirmed && byPlace.get(s.placeId);
    if (c) out[`${di}:${si}`] = c;
  }));
  return out;
}

// «أضيفه بنفسي»: the traveler's own activity (#35). Unknown place or duration is sent as
// missing (server answers edit_needs_input) — never guessed. Time: first fitting gap or a given time.
const DURATIONS = [30, 60, 90, 120];
function addRequest(model, dayId, draft) {
  const title = String(draft.title ?? '').trim();
  if (!title) throw new Error('اكتب اسم النشاط.');
  const place = String(draft.place ?? '').trim();
  const body = {kind: 'add', baseRevision: model.revision, dayId, title};
  if (place) body.place = place;
  if (Number.isInteger(draft.duration)) body.duration = draft.duration;
  if (draft.at) {
    const start = tp.parseTime(draft.at);
    if (start === null) throw new Error('اختر الوقت.');
    body.start = start;
  }
  return body;
}

// The server removed an obsolete saved ID (#127): forget it in the template and the selection
// so the stop is chosen again instead of being sent with the same ID.
function dropObsolete(route, obsolete) {
  if (!obsolete?.length) return route;
  const hit = (dayId, id) => obsolete.some(o => o.dayId === dayId && o.stopId === id);
  // An obsolete neighbor overnight ID is reported on this stop too (#178): drop the lock as well.
  const template = {...route.template, days: route.template.days.map(d => ({...d, stops: d.stops.map(s => {
    if (!hit(d.dayId, s.id)) return s;
    const {requiredPlaceId, requiredSavedAt, ...rest} = s;
    return {...rest, savedPlaceId: null, savedAt: null};
  })}))};
  let selection = route.selection;
  const chosen = {...route.chosen};
  template.days.forEach((d, di) => d.stops.forEach((s, si) => {
    if (!hit(d.dayId, s.id)) return;
    selection = changedStop(selection, di, si, '', false);
    delete chosen[`${di}:${si}`];
  }));
  return {...route, template, selection, chosen};
}

// #411: deleting an activity is not cancelling its booking. A booked activity says so before
// the deletion and after it; the booking stays with the venue and is not touched by Rihla.
// Booked = the contract's bookingState «confirmed», a linked booking, or an imported confirmation.
const isBooked = item => !!item && (item.bookingState === 'confirmed' || !!item.bookingId || (item.kind === 'booking' && item.status === 'imported_confirmation'));
const REMOVAL = {
  notice: 'حذفه من برنامجك لا يلغي حجزه: يبقى الحجز قائمًا لدى الجهة كما هو. لإلغائه تواصل مع الجهة نفسها.',
  done: 'حُذف النشاط من برنامجك. الحجز ما زال قائمًا لدى الجهة.',
};
const removalNotice = booked => (booked ? REMOVAL.notice : null);
const removalDone = (booked, plain) => (booked ? REMOVAL.done : plain);

module.exports = {isBooked, removalNotice, removalDone, REMOVAL, reuseGroups, applyReuse, dropObsolete, addRequest, DURATIONS, impactView, routeView, routeSelection, changedStop, changedMode, reviewView, editError, issueText, MODE, repairView, carryChosen};
