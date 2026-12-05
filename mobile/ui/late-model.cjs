// «تأخرت» — re-plan the rest of today (issue #35; server: active-replan / active-approve).
// Request building and validation reuse mobile/active-form.cjs (same rules the server enforces).
// Only the remaining legs are recomputed; protected times and completed visits never move.
const f = require('./format.cjs');
const active = require('../active-form.cjs');
const {localClock} = require('../trip-presentation.cjs');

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

module.exports = {historyOptions, readyOptions, stopsView, resultView, lateError, MODE, active};
