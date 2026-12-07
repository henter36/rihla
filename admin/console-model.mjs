// Pure view logic for the unified admin console (issue #75). No DOM, no fetch.
// Inputs are the payloads of /library/me, /support/me, /library/drafts,
// /support/cases and (when C9 #68 lands) /admin/metrics.

export const ROLE_LABEL = {
  library_editor: 'محرر المكتبة', library_approver: 'معتمد المكتبة', library_audit: 'مدقق المكتبة',
  evidence_editor: 'محرر الأدلة', evidence_approver: 'معتمد الأدلة', image_editor: 'محرر الصور', image_approver: 'معتمد الصور',
  support: 'دعم', support_dispatch: 'إسناد الدعم', support_audit: 'تدقيق الدعم',
  metrics_read: 'قراءة المؤشرات',
};
const CASE_STATUS = {pending: 'بانتظار الإسناد', active: 'قيد المعالجة', closed: 'مغلقة', revoked: 'مسحوبة', expired: 'منتهية'};
const CASE_CATEGORY = {generation: 'توليد الجدول', schedule: 'الجدول', route: 'التنقل', status: 'حالة الحجز', technical: 'تقنية', other: 'أخرى'};
const PRIORITY = {normal: 'عادية', high: 'عالية', critical: 'حرجة'};
const DRAFT_KIND = {venue: 'مكان', session: 'فعالية'};

const toMs = value => (typeof value === 'number' ? value : Date.parse(value));

function count(n, one, two, few, many) {
  if (n === 1) return one;
  if (n === 2) return two;
  return n <= 10 ? `${n} ${few}` : `${n} ${many}`;
}

function span(minutes) {
  if (minutes < 60) return count(minutes, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة');
  if (minutes < 1440) return count(Math.round(minutes / 60), 'ساعة', 'ساعتين', 'ساعات', 'ساعة');
  return count(Math.round(minutes / 1440), 'يوم', 'يومين', 'أيام', 'يومًا');
}

export function relativeTime(value, now) {
  const t = toMs(value);
  if (!Number.isFinite(t)) return 'غير معروف';
  if (Math.abs(now - t) < 60000) return 'الآن';
  const minutes = Math.round((now - t) / 60000);
  const text = span(Math.abs(minutes));
  return minutes < 0 ? `بعد ${text}` : `منذ ${text}`;
}

// Sections shown in the sidebar depend only on the roles the server returned.
export function sectionsFor({library, support}) {
  const lib = library?.roles ?? [];
  const sup = support?.roles ?? [];
  const sections = [{id: 'overview', label: 'نظرة عامة'}];
  const reviewer = lib.some(r => /_(approver|editor)$/.test(r)) || sup.includes('support_dispatch');
  if (reviewer) sections.push({id: 'queue', label: 'قائمة المراجعة'});
  if (lib.length) sections.push({id: 'library', label: 'المكتبة', href: '/library-admin/'});
  if (sup.some(r => r.startsWith('support'))) sections.push({id: 'support', label: 'الدعم', href: '/admin/'});
  if (lib.includes('library_audit')) sections.push({id: 'audit', label: 'سجل عمليات المكتبة', href: '/library-admin/'});
  else if (sup.includes('support_audit')) sections.push({id: 'audit', label: 'سجل عمليات الدعم', href: '/admin/'});
  return sections;
}

export function rolesText({library, support}) {
  const roles = [...new Set([...(library?.roles ?? []), ...(support?.roles ?? [])])];
  return roles.map(r => ROLE_LABEL[r]).filter(Boolean).join(' · ') || 'بلا أدوار إدارية';
}

function draftBlocker(draft, own) {
  if (own) return 'يحتاج معتمدًا غيرك';
  if (draft.conflicts?.blocking) return 'يوجد تعارض يجب حله';
  return null;
}

function draftRow(d, me, now) {
  const own = d.editorId === me;
  return {
    id: d.id, area: 'المكتبة', title: d.observation?.name ?? 'سجل بلا اسم',
    detail: [DRAFT_KIND[d.kind] ?? 'سجل', d.observation?.city].filter(Boolean).join(' · '),
    who: own ? 'قدّمته أنت' : 'موظف آخر',
    when: d.expiresAt ? `ينتهي ${relativeTime(d.expiresAt, now)}` : null,
    blocked: draftBlocker(d, own),
    href: '/library-admin/',
  };
}

function caseRow(c, now) {
  return {
    id: c.id, area: 'الدعم', title: CASE_CATEGORY[c.category] ?? 'طلب دعم',
    detail: `أولوية ${PRIORITY[c.priority] ?? 'غير محددة'} · ${CASE_STATUS[c.status]}`,
    who: 'مسافر', when: c.createdAt ? relativeTime(c.createdAt, now) : null, blocked: null, href: '/admin/',
  };
}

// Review queue: pending library drafts + support cases awaiting assignment.
// Dual approval is enforced by the server; the console only explains it.
export function reviewQueue({drafts, cases, me, now}) {
  const pendingDrafts = (drafts?.items ?? []).filter(d => d.status === 'pending').map(d => draftRow(d, me, now));
  const pendingCases = (cases?.cases ?? []).filter(c => c.status === 'pending').map(c => caseRow(c, now));
  return [...pendingDrafts, ...pendingCases];
}

const METRICS = [
  ['errorsPer100Stops', 'أخطاء لكل 100 محطة', v => String(v)],
  ['costPerPlanSar', 'تكلفة البرنامج الواحد', v => `${v} ر.س`],
  ['bookingExtractionAccuracy', 'دقة استخراج الحجوزات', v => `${Math.round(v * 100)}%`],
  ['tripsUsingNowPct', 'رحلات استُخدمت فيها «الآن»', v => `${Math.round(v)}%`],
];
// metrics: AdminMetrics payload, or null when /admin/metrics is not served yet (C9 #68).
export function metricCards(metrics) {
  return METRICS.map(([key, label, fmt]) => {
    if (!metrics) return {key, label, value: 'غير متاح بعد', target: null, measured: false};
    const m = metrics.metrics?.[key];
    const measured = Number.isFinite(m?.value);
    return {key, label, value: measured ? fmt(m.value) : 'غير مقاس', target: Number.isFinite(m?.target) ? `الهدف ${fmt(m.target)}` : null, measured};
  });
}

export function alertRows(metrics) {
  return (metrics?.alerts ?? []).map(a => ({tone: ['info', 'warning', 'danger'].includes(a.severity) ? a.severity : 'info', text: a.text}));
}

// «جودة إعداد الرحلات» (#300, owner decision 2026-12-07): the operational checks of trip drafts
// live here, not in the traveler's app. Counts only — no traveler or activity names.
const pct = (part, whole) => (Number.isInteger(part) && Number.isInteger(whole) && whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—');
const of = (part, whole) => (Number.isInteger(part) && Number.isInteger(whole) ? `${part} من ${whole}` : '—');
export function qualityCards(q) {
  if (!q) return [];
  const a = q.activities ?? {};
  return [
    {label: 'مسودات رحلات جديدة', value: String(q.drafts ?? '—'), sub: null},
    {label: 'مسودات رُوجعت مساراتها', value: pct(q.routeReviewed, q.drafts), sub: of(q.routeReviewed, q.drafts)},
    {label: 'اعتماد منعه تدقيق الجدول', value: String(q.approvalBlocked ?? '—'), sub: `من ${(q.approved ?? 0) + (q.approvalBlocked ?? 0)} محاولة اعتماد`},
    {label: 'أنشطة لها مصدر مسجّل', value: pct(a.sourceScoped, a.scheduled), sub: of(a.sourceScoped, a.scheduled)},
    {label: 'جلسات تصريح منظمها مؤيَّد', value: String(a.corroborated ?? '—'), sub: null},
    {label: 'زيارات بتقدير ضوء النهار', value: String(a.daylight ?? '—'), sub: null},
    {label: 'وجهات بسجل مصادر مهيأ', value: pct(q.sourceRegistry?.configured, (q.sourceRegistry?.configured ?? 0) + (q.sourceRegistry?.notConfigured ?? 0) + (q.sourceRegistry?.invalid ?? 0)),
      sub: q.sourceRegistry?.invalid ? `ملف سجل غير صالح: ${q.sourceRegistry.invalid}` : null},
  ];
}
const REGISTRY = {configured: 'مهيأ', not_configured: 'غير مهيأ', destination_not_configured: 'غير مهيأ لهذه الوجهة', configuration_invalid: 'ملف غير صالح'};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const validItineraryId = id => UUID.test(String(id ?? '').trim().toLowerCase());
function entranceText(a) {
  if (a.entranceRoute) return of(a.entranceRoute.matched, a.entranceRoute.total);
  return a.daylight ? 'لم تُراجع' : 'لا زيارات نهارية';
}
export function auditRows(a) {
  if (!a) return [];
  const route = a.routeReadiness ? of(a.routeReadiness.reviewed, a.routeReadiness.scheduled) : 'لم تُراجع للنسخة الحالية';
  return [
    {label: 'النسخة', value: String(a.revision)},
    {label: 'سجل المصادر', value: [REGISTRY[a.sourceRegistry?.status] ?? '—', a.sourceRegistry?.registered != null ? `رُجع إلى ${of(a.sourceRegistry.consulted, a.sourceRegistry.registered)}` : null].filter(Boolean).join(' · ')},
    {label: 'تدقيق الجدول', value: `مطابق ${a.scheduleGate.reviewed} · يحتاج معالجة ${a.scheduleGate.issues} · من المسافر ${a.scheduleGate.travelerSupplied}`, warn: a.scheduleGate.issues > 0},
    {label: 'أدلة المصادر', value: a.sourceReadiness ? `مصدر مسجّل ${of(a.sourceReadiness.scoped, a.sourceReadiness.total)} · منظم مؤيَّد ${a.sourceReadiness.corroborated}` : '—'},
    {label: 'محطات رُوجعت انتقالاتها', value: route, warn: !a.routeReadiness},
    {label: 'مداخل زيارات النهار', value: entranceText(a)},
    {label: 'الإتاحة الفعلية', value: 'غير مؤكدة (لا يثبتها أي تدقيق هنا)'},
  ];
}
