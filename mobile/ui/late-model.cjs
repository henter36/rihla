// «تأخرت» — re-plan the rest of today (issue #35; server: active-replan / active-approve).
// Request building and validation reuse mobile/active-form.cjs (same rules the server enforces).
// Only the remaining legs are recomputed; protected times and completed visits never move.
const f = require('./format.cjs');
const active = require('../active-form.cjs');
const {localClock} = require('../trip-presentation.cjs');
const ap = require('./auto-places.cjs');

const MODE = {walk: 'مشي', transit: 'نقل عام'};
const CODES = {
  ACTIVE_PROTECTED_ARRIVAL_CONFLICT: 'لا نلحق موعدًا محميًا (حجزًا أو موعدًا مثبتًا) بهذا الترتيب.',
  ACTIVE_PROTECTED_APPOINTMENT_MISSED: 'فات موعد محمي؛ لا نغيّره من هنا. راجع الحجز مع مزوده.',
  ACTIVE_WINDOW_CONFLICT: 'لا يتسع نشاط ضمن ساعات توفره بعد التأخير.',
  ACTIVE_ARRIVAL_OUTSIDE_DAY: 'لا يتسع ما بقي قبل نهاية اليوم.',
  ACTIVE_ORIGINAL_SCHEDULE_CONFLICT: 'يتعارض الترتيب مع موعد ثابت في البرنامج.',
  ACTIVE_ROUTE_FAILED: 'تعذر الحصول على تقدير المسار الآن؛ لم يتغير شيء.',
  ACTIVE_ROUTE_BUDGET: 'بقية اليوم أطول من حد الحساب الواحد.',
  ACTIVE_BUSY: 'حساب آخر جارٍ؛ حاول بعد قليل.',
  ACTIVE_REVIEW_EXPIRED: 'انتهت صلاحية المعاينة؛ احسبها مرة أخرى.',
  ACTIVE_REVIEW_STALE: 'تغيّر البرنامج بعد الحساب؛ احسبه مرة أخرى.',
  ACTIVE_STATE_STALE_OR_NOT_STARTED: 'اليوم لم يبدأ بعد أو تغيّر البرنامج؛ حدّث الشاشة.',
  ACTIVE_CAPTURE_INVALID: 'أكّد مكانك الحالي مجددًا؛ صلاحيته عشر دقائق.',
  ACTIVE_READY_TIME_INVALID: 'اختر وقت استعداد بعد الآن وقبل نهاية اليوم.',
  ACTIVE_HISTORY_INVALID: 'راجع ما أنهيتموه؛ يُؤكَّد بالترتيب وبعد انتهاء وقته فقط.',
  ACTIVE_PROTECTED_SKIP: 'لا يمكن تجاوز موعد محمي.',
  ACTIVE_SKIP_APPROVAL_REQUIRED: 'وافق على قائمة التجاوز قبل الاعتماد.',
};

const nowMinute = (zone, now) => localClock(zone, now)?.minute ?? null;

// Which prefix of today's visits the traveler may mark as done (in order, only those that ended).
function historyOptions(template, now) {
  const m = nowMinute(template.zone, now);
  const out = [];
  for (let n = template.completedIds.length; n <= template.activities.length; n++) {
    if (n > 0 && template.activities[n - 1].start + template.activities[n - 1].duration > m) break;
    out.push({value: n, label: n === 0 ? 'لم ننهِ شيئًا بعد' : `أنهينا حتى «${template.activities[n - 1].title}»`});
  }
  return out;
}

function readyOptions(day, now) {
  const m = nowMinute(day.zone, now);
  return [5, 10, 15, 30].map(d => m + d).filter(t => t < day.end).map(t => ({value: f.clock(t), label: `${f.clock(t)}`}));
}

function stopsView(template, form, chosen) {
  return active.stopRows(template, form).map(row => {
    const s = form.stops[row.activityId];
    const reuse = s?.confirmed ? null : Object.values(chosen).find(c => c.label === row.label) ?? null;
    return {
      key: row.activityId, label: row.label,
      title: row.activityId === '$return' ? `العودة إلى ${row.label}` : row.title,
      locked: row.protected,
      chosen: s?.confirmed ? chosen[row.activityId]?.name ?? 'مكان مؤكد' : null,
      mode: s?.mode ?? null,
      reuse: reuse && {placeId: reuse.placeId, name: reuse.name},
    };
  });
}

const titleIn = (template, id) => template.activities.find(a => a.id === id)?.title ?? (id === '$return' ? 'العودة' : 'النشاط');

function resultView(r, template) {
  if (r.status === 'active_replan_ready') {
    return {
      state: 'ready',
      changes: r.changes.map(c => c.to === null ? `«${c.title ?? titleIn(template, c.activityId)}» يُتجاوز` : `«${c.title ?? titleIn(template, c.activityId)}» من ${f.clock(c.from)} إلى ${f.clock(c.to)}`),
      skipped: r.skipped.map(a => a.title),
      legs: r.legs.map(l => `${titleIn(template, l.toActivityId)}: ${MODE[l.mode] ?? l.mode}، تصل ${f.clock(l.estimatedArrival)} (مع الهامش ${f.clock(l.bufferedArrival)})`),
      note: r.note,
    };
  }
  return {
    state: 'blocked',
    issues: (r.issues ?? []).map(i => CODES[i.code] ?? i.message ?? 'تعذر ترتيب بقية اليوم.'),
    skips: (r.options ?? []).filter(o => o.kind === 'review_skip').map(o => ({activityId: o.activityId, label: `تجاوز «${o.title}» وأعد الحساب`})),
    note: r.note,
  };
}

function lateError(e) {
  if (e?.offline) return 'لا اتصال؛ لم يتغير شيء.';
  return CODES[e?.code] ?? (e?.message || 'تعذر ترتيب بقية اليوم.');
}

// Rihla prepares «تأخرت» (owner decision, 2026-12-08): remaining stops get places by their
// labels, and the traveler is assumed at the last finished visit (or the day's base) unless a
// current place or device reading is already set. Labels without a result stay open; nothing is
// sent before «احسب» and nothing saved before «اعتمد».
// Owner decision (2026-12-08): what the schedule says has ended is assumed done (in order, only
// visits whose time has passed — the same rule the server enforces); the traveler corrects it.
function scheduleHistory(template, form, now) {
  const options = historyOptions(template, now);
  const last = options.at(-1);
  if (!form || !last || last.value <= form.completedCount) return {form, assumed: null};
  return {form: active.changeHistory(template, form, last.value, now), assumed: template.activities[last.value - 1].title};
}
const ASSUMED_DONE = title => `افترضنا أنكم أنهيتم حتى «${title}» حسب الجدول. غيّره إن لم يكن كذلك.`;

const validId = x => typeof x === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(x);
// The approved place of where the traveler is assumed to be: the last finished visit, or the
// day's start (last night's lodging).
function savedPlaceAt(template, done) {
  const id = done > 0 ? template.activities[done - 1].savedPlaceId : template.startSavedPlaceId;
  return validId(id) ? id : null;
}

const text = x => typeof x === 'string' && x.trim() !== '' ? x : null;
function lodgingOf(template, day) {
  return text(template.startPlace) ?? text(day?.startPlace) ?? text(template.endPlace);
}

async function prepareLate(template, form, locality, search, known = new Map(), day = null) {
  const rows = active.stopRows(template, form).filter(r => !form.stops[r.activityId]?.confirmed);
  // #401: places already approved for this trip come from the template; only the rest is searched.
  const savedOf = r => r.activityId === '$return' ? template.endSavedPlaceId : template.activities.find(a => a.id === r.activityId)?.savedPlaceId;
  const saved = rows.filter(r => validId(savedOf(r)));
  const open = rows.filter(r => !validId(savedOf(r)));
  const done = form.completedCount;
  // Owner decision (2026-12-08): with nothing finished, the traveler is assumed at the day's lodging
  // unless something says otherwise. The day's start place is last night's lodging, so a hotel
  // change today still starts from the old hotel; the end place is only a fallback.
  const here = done > 0 ? template.activities[done - 1].place : lodgingOf(template, day);
  const needCurrent = !form.currentId && !form.currentFix && typeof here === 'string' && here.trim() !== '';
  const labels = [...new Set([...open.map(r => r.label), ...(needCurrent ? [here] : [])])];
  const savedHere = needCurrent ? savedPlaceAt(template, done) : null;
  const toSearch = savedHere && !open.some(r => r.label === here) ? labels.filter(l => l !== here) : labels;
  const {found} = await ap.resolve(toSearch, locality, search, known);
  const at = l => found.get(String(l ?? '').trim().toLowerCase());
  const stops = {}, chosen = {};
  for (const r of saved) {
    stops[r.activityId] = {placeId: savedOf(r), confirmed: true};
    chosen[r.activityId] = {label: r.label, placeId: savedOf(r), name: r.label};
  }
  for (const r of open) {
    const p = at(r.label);
    if (!p) continue;
    stops[r.activityId] = {placeId: p.placeId, confirmed: true};
    chosen[r.activityId] = {label: r.label, placeId: p.placeId, name: p.name};
  }
  let c = null;
  if (needCurrent) c = savedHere ? {placeId: savedHere, name: here} : at(here);
  return {stops, chosen, current: c ? {placeId: c.placeId, name: c.name, label: here} : null, known: new Map([...known, ...found])};
}

// A device reading that was invalidated is removed; a chosen place stays.
const dropFix = form => form?.currentFix ? {...form, currentFix: null, capturedAt: null} : form;

const CURRENT_NOTE = 'لا نحفظ هذه النقطة. قراءة الجهاز صالحة دقيقتين، والمكان المحدد عشر دقائق.';

module.exports = {scheduleHistory, ASSUMED_DONE, dropFix, CURRENT_NOTE, prepareLate, historyOptions, readyOptions, stopsView, resultView, lateError, MODE, active};
