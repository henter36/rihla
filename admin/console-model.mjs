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
export function sectionsFor({library, support, ai}) {
  const lib = library?.roles ?? [];
  const sup = support?.roles ?? [];
  const sections = [{id: 'overview', label: 'نظرة عامة'}];
  const reviewer = lib.some(r => /_(approver|editor)$/.test(r)) || sup.includes('support_dispatch');
  if (reviewer) sections.push({id: 'queue', label: 'قائمة المراجعة'});
  if (lib.length) sections.push({id: 'library', label: 'المكتبة', href: '/library-admin/'});
  if (ai?.tasks) sections.push({id: 'ai', label: 'إعدادات النماذج'});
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

// ---- إعدادات نماذج الذكاء الاصطناعي (#529، عقد proposed admin-ai-tasks)
// The server owns the model catalog and the hard limits; this page only shows them and
// refuses to send what the server would reject. Settings apply to new runs only.
export const EFFORT_LABEL = {none: 'بلا تفكير', low: 'منخفض', medium: 'متوسط', high: 'عالٍ', xhigh: 'عالٍ جدًا', max: 'أقصى'};
const num = n => Number(n).toLocaleString('en-US');
const modelOf = (models, id) => (models ?? []).find(m => m.id === id) ?? null;
export const effortsFor = (models, id) => modelOf(models, id)?.reasoningEfforts ?? [];
export const TOOL_LABEL = {web_search: 'بحث الويب', file_search: 'بحث الملفات', functions: 'أدوات المنصة'};
export const DEPTH_LABEL = {low: 'منخفض', medium: 'متوسط', high: 'عالٍ'};
const TRIGGER_LABEL = {on_request: 'عند الطلب', scheduled: 'مجدولة', event: 'عند حدث'};
const usd = n => `${Math.round(n * 100) / 100} $`;
function fallbackText(id, fallback) {
  if (!id) return 'بلا احتياطي';
  return fallback ? fallback.label : `${id} (غير موجود في الكتالوج)`;
}
// A warning, not a block (owner, #542): the ceiling of the reply alone already passes the reference.
function costWarning(ref, cost, span) {
  if (ref == null || cost == null || cost <= ref) return null;
  return `أعلى تكلفة للرد ${span}(${usd(cost)}) تتجاوز مرجع التكلفة (${usd(ref)}). تنبيه فقط؛ لا يُمنع التشغيل.`;
}
const toolsText = s => s.tools.length
  ? s.tools.map(t => t === 'web_search' && s.searchContextSize ? `${TOOL_LABEL[t]} (عمق ${DEPTH_LABEL[s.searchContextSize]})` : TOOL_LABEL[t] ?? t).join('، ')
  : 'بلا أدوات';

// What one run may use for a trip of `days` days: base plus per day, never past the model or the code ceiling.
export function effectiveLimits(task, models, days = 1) {
  const s = task.settings, m = modelOf(models, s.model);
  const d = s.perDay ? Math.max(1, days) : 0;
  const tokenCeiling = Math.min(task.hardLimits.maxOutputTokens, m?.maxOutputTokens ?? Infinity);
  return {
    toolCalls: Math.min(task.hardLimits.maxToolCalls, s.maxToolCalls + d * (s.perDay?.toolCalls ?? 0)),
    outputTokens: Math.min(tokenCeiling, s.maxOutputTokens + d * (s.perDay?.outputTokens ?? 0)),
  };
}

// Upper bound of the reply's output cost at the catalog's reference price; searches and input are extra.
export function outputCostCeiling(task, models, days = 1) {
  const price = modelOf(models, task.settings.model)?.pricePerMTok;
  if (!price) return null;
  return Math.round(effectiveLimits(task, models, days).outputTokens * price.output / 1e4) / 100;
}

export function aiTaskCards(data, {days = 7, now = Date.now()} = {}) {
  if (!data?.tasks) return [];
  return data.tasks.map(t => {
    const s = t.settings, m = modelOf(data.models, s.model);
    const lim = effectiveLimits(t, data.models, days);
    const cost = outputCostCeiling(t, data.models, days);
    const fallback = s.fallbackModel ? modelOf(data.models, s.fallbackModel) : null;
    const ref = s.costReferenceUsd;
    return {
      task: t.task, label: t.label, purpose: t.purpose, revision: t.revision, enabled: s.enabled,
      rows: [
        ['النموذج', m ? m.label : `${s.model} (غير موجود في الكتالوج)`],
        ['مستوى التفكير', s.reasoningEffort ? EFFORT_LABEL[s.reasoningEffort] : 'لا يُضبط'],
        ['عمليات البحث', s.perDay ? `${s.maxToolCalls} + ${s.perDay.toolCalls} لكل يوم` : String(s.maxToolCalls)],
        ['حد الرد (رموز)', s.perDay ? `${num(s.maxOutputTokens)} + ${num(s.perDay.outputTokens)} لكل يوم` : num(s.maxOutputTokens)],
        ...(s.perDay ? [[`لرحلة ${days} أيام`, `حتى ${lim.toolCalls} عملية بحث و${num(lim.outputTokens)} رمز`]] : []),
        ...(cost == null ? [] : [['أعلى تكلفة للرد', `${cost} $ (دون البحث والمدخلات)`]]),
        ['الأدوات', toolsText(s)],
        ['النموذج الاحتياطي', fallbackText(s.fallbackModel, fallback)],
        ['المهلة', `${s.timeoutSeconds} ث (السقف ${t.hardLimits.maxTimeoutSeconds} ث)`],
        ['مرجع التكلفة', ref == null ? 'لا مرجع' : `${usd(ref)} للتشغيل · للقياس فقط`],
        ['متى تعمل', t.triggers.map(g => `${TRIGGER_LABEL[g.kind] ?? g.kind}: ${g.label}`).join('، ')],
        ['آخر تعديل', `${relativeTime(t.updatedAt, now)} · ${t.updatedBy ?? 'الإعداد الافتراضي'}`],
      ],
      missingModel: !m,
      missingFallback: !!s.fallbackModel && !fallback,
      costWarning: costWarning(ref, cost, s.perDay ? 'لرحلة ' + days + ' أيام ' : ''),
      fixed: {text: t.fixedInstructions, fingerprint: t.fixedInstructionsFingerprint},
    };
  });
}

// Checks the form the way the server will, and builds the PUT body. Nothing is sent on an error.
export function aiUpdate(task, models, form) {
  const errors = [];
  const m = modelOf(models, form.model);
  if (!m) errors.push('اختر نموذجًا من الكتالوج.');
  const effort = form.reasoningEffort || null;
  if (m && effort && !m.reasoningEfforts.includes(effort)) errors.push('مستوى التفكير غير مدعوم لهذا النموذج.');
  if (m && !effort && m.reasoningEfforts.length) errors.push('اختر مستوى التفكير.');
  const int = (v, name, min, max) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) { errors.push(`${name}: رقم صحيح من ${min} إلى ${max}.`); return null; }
    return n;
  };
  const tokenMax = Math.min(task.hardLimits.maxOutputTokens, m?.maxOutputTokens ?? task.hardLimits.maxOutputTokens);
  const maxToolCalls = int(form.maxToolCalls, 'عمليات البحث', 0, task.hardLimits.maxToolCalls);
  const maxOutputTokens = int(form.maxOutputTokens, 'حد الرد', 1000, tokenMax);
  let perDay = null;
  if (task.settings.perDay) {
    perDay = {toolCalls: int(form.perDayToolCalls, 'البحث لكل يوم', 0, 100), outputTokens: int(form.perDayOutputTokens, 'الرموز لكل يوم', 0, 200000)};
  }
  const tools = [...new Set([form.tools ?? []].flat().map(String))];
  if (m && tools.some(t => !m.tools.includes(t))) errors.push('أداة غير مدعومة لهذا النموذج.');
  let searchContextSize = null;
  if (tools.includes('web_search')) {
    searchContextSize = form.searchContextSize || null;
    if (!DEPTH_LABEL[searchContextSize]) errors.push('اختر عمق البحث.');
  }
  const fallbackModel = form.fallbackModel || null;
  const fb = fallbackModel ? modelOf(models, fallbackModel) : null;
  if (fallbackModel && !fb) errors.push('النموذج الاحتياطي من الكتالوج فقط.');
  else if (fallbackModel && fallbackModel === form.model) errors.push('النموذج الاحتياطي يختلف عن الرئيسي.');
  else if (fb && tools.some(t => !fb.tools.includes(t))) errors.push('النموذج الاحتياطي لا يدعم الأدوات المختارة.');
  const timeoutSeconds = int(form.timeoutSeconds, 'المهلة (ثوانٍ)', 10, Math.min(3600, task.hardLimits.maxTimeoutSeconds));
  let costReferenceUsd = null;
  const refText = String(form.costReferenceUsd ?? '').trim();
  if (refText) {
    costReferenceUsd = Number(refText);
    if (!/^\d+(\.\d{1,2})?$/.test(refText) || costReferenceUsd > 10000) { errors.push('مرجع التكلفة: مبلغ بالدولار حتى منزلتين، من 0 إلى 10000، أو اتركه فارغًا.'); }
  }
  const guidance = String(form.guidance ?? '');
  if (guidance.length > 20000) errors.push('التوجيه أطول من 20000 حرف.');
  const reason = String(form.reason ?? '').trim();
  if (reason.length < 3) errors.push('اكتب سبب التعديل.');
  if (errors.length) return {errors, body: null};
  return {errors, body: {expectedRevision: task.revision, reason, settings: {model: m.id, reasoningEffort: effort, maxToolCalls, maxOutputTokens, perDay, enabled: !!form.enabled, guidance, tools, searchContextSize, fallbackModel, timeoutSeconds, costReferenceUsd}}};
}

export function aiUpdateError(status) {
  if (status === 409) return 'عدّل شخص آخر هذا الإعداد منذ فتحه. حدّث الصفحة وأعد التعديل.';
  if (status === 422) return 'رفض الخادم القيم: نموذج غير مهيأ، أو مستوى أو أداة غير مدعومة، أو رقم فوق السقف.';
  if (status === 403) return 'التعديل يحتاج دور ai_settings_admin.';
  return 'تعذر حفظ التعديل. لم يتغير شيء.';
}

const FIELD = {model: 'النموذج', reasoningEffort: 'مستوى التفكير', maxToolCalls: 'عمليات البحث', maxOutputTokens: 'حد الرد', perDay: 'الزيادة لكل يوم', enabled: 'التفعيل', guidance: 'التوجيه',
  tools: 'الأدوات', searchContextSize: 'عمق البحث', fallbackModel: 'النموذج الاحتياطي', timeoutSeconds: 'المهلة', costReferenceUsd: 'مرجع التكلفة'};
const show = (field, v) => {
  if (v == null) return {fallbackModel: 'بلا احتياطي', costReferenceUsd: 'لا مرجع'}[field] ?? '—';
  if (field === 'reasoningEffort') return EFFORT_LABEL[v] ?? v;
  if (field === 'enabled') return v ? 'مفعّل' : 'موقوف';
  if (field === 'perDay') return `${v.toolCalls} بحث · ${num(v.outputTokens)} رمز`;
  if (field === 'tools') return v.length ? v.map(t => TOOL_LABEL[t] ?? t).join(' و') : 'بلا أدوات';
  if (field === 'searchContextSize') return DEPTH_LABEL[v] ?? v;
  if (field === 'timeoutSeconds') return `${v} ث`;
  if (field === 'costReferenceUsd') return usd(v);
  if (typeof v === 'number') return num(v);
  return String(v);
};
export function aiHistoryRows(history, now = Date.now()) {
  return (history?.revisions ?? []).map(r => ({
    revision: r.revision,
    when: relativeTime(r.at, now),
    by: r.by ?? 'الإعداد الافتراضي',
    reason: r.reason,
    changes: r.changes.length ? r.changes.map(c => `${FIELD[c.field] ?? c.field}: ${show(c.field, c.from)} ← ${show(c.field, c.to)}`).join('، ') : '—',
    runs: r.runs.count ? [`${r.runs.succeeded} من ${r.runs.count} ناجحة`, r.runs.medianSeconds == null ? null : `${Math.round(r.runs.medianSeconds)} ث`, r.runs.meanCostUsd == null ? null : `${r.runs.meanCostUsd} $`, r.runs.meanScore == null ? null : `تقييم ${r.runs.meanScore}`, r.runs.fallbackRuns ? `${r.runs.fallbackRuns} بالاحتياطي` : null, r.runs.overCostReference ? `${r.runs.overCostReference} فوق مرجع التكلفة` : null].filter(Boolean).join(' · ') : 'لا تشغيلات',
  }));
}
