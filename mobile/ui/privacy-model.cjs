// بياناتي والخصوصية (issue #30; contract PrivacySummary, proposed).
// Only what the server reports is shown: storage, retention per category, active integrations
// and export/delete requests. Nothing is deleted from the app directly; requests go to a reviewed path.
const f = require('./format.cjs');

const ACCESS = {read: 'قراءة', write: 'إضافة', send: 'إرسال نيابةً عنك'};
const REQUEST_STATUS = {
  received: {label: 'استُلم', tone: 'neutral'},
  in_progress: {label: 'قيد المعالجة', tone: 'warn'},
  completed: {label: 'اكتمل', tone: 'success'},
  rejected: {label: 'تعذّر التنفيذ', tone: 'danger'},
  cancelled: {label: 'أُلغي', tone: 'neutral'},
};
const KIND = {export: 'نسخة من بياناتي', delete: 'حذف بياناتي'};
const OPEN = new Set(['received', 'in_progress']);

function integrationView(i) {
  const active = i.status === 'active';
  return {
    id: i.id,
    label: i.label,
    purpose: i.purpose,
    access: 'الصلاحية: ' + i.access.map(a => ACCESS[a]).filter(Boolean).join(' و'),
    status: active ? {label: 'مفعّل', tone: 'success'} : {label: 'مسحوب', tone: 'neutral'},
    since: active && i.grantedAt ? `منذ ${f.shortDate(i.grantedAt.slice(0, 10))}` : null,
    canRevoke: active && i.revocable === true,
    onRevoke: i.onRevoke,
  };
}

const day = iso => f.shortDate(String(iso).slice(0, 10));

// Owner decisions (#30, 5 Dec 2026): deletion runs automatically 7 days after the request and
// can be cancelled until then; an export is downloaded in the app within 7 days.
function scheduleText(r, now) {
  if (r.kind === 'delete' && OPEN.has(r.status) && r.executeAfter) return `يُنفذ تلقائيًا في ${day(r.executeAfter)}${r.canCancel ? '، ويمكنك إلغاؤه قبل ذلك' : ''}.`;
  if (r.kind === 'export' && r.status === 'completed' && r.downloadUntil) {
    return Date.parse(r.downloadUntil) > now ? `متاحة للتنزيل حتى ${day(r.downloadUntil)}.` : 'انتهت مدة التنزيل؛ اطلب نسخة جديدة.';
  }
  return null;
}

const expiredExport = (r, now) => r.kind === 'export' && r.status === 'completed' && !!r.downloadUntil && Date.parse(r.downloadUntil) <= now;

function requestView(r, now) {
  const st = REQUEST_STATUS[r.status] ?? {label: r.status, tone: 'neutral'};
  const downloadable = r.kind === 'export' && r.status === 'completed' && !!r.downloadUntil && Date.parse(r.downloadUntil) > now;
  return {
    id: r.id, title: KIND[r.kind] ?? r.kind, status: st, date: day(r.createdAt),
    // A note written when the copy was ready is stale once the download window has passed.
    note: expiredExport(r, now) ? null : r.note,
    schedule: scheduleText(r, now),
    canCancel: r.kind === 'delete' && r.canCancel === true && OPEN.has(r.status),
    canDownload: downloadable,
  };
}

function privacyView(summary, now = Date.now()) {
  if (!summary) return {available: false, message: 'إدارة البيانات غير متاحة من الخادم بعد. لطلب نسخة من بياناتك أو حذفها تواصل مع الدعم.'};
  const requests = [...summary.requests].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const open = kind => requests.some(r => r.kind === kind && OPEN.has(r.status));
  return {
    available: true,
    storage: summary.storage,
    categories: summary.categories.map(c => ({id: c.id, label: c.label, detail: `${c.purpose} · يُحتفظ بها: ${c.retention}`})),
    integrations: summary.integrations.map(integrationView),
    noIntegrations: summary.integrations.length === 0 ? 'لا تكاملات مفعّلة.' : null,
    requests: requests.map(r => requestView(r, now)),
    canExport: !open('export'),
    canDelete: !open('delete'),
  };
}

// The confirmation text shown before any request that changes what Rihla may process.
function confirmation(action, view) {
  if (action.kind === 'revoke') {
    const i = view.integrations.find(x => x.id === action.id);
    return i && {title: `سحب إذن «${i.label}»؟`, body: i.onRevoke, cta: 'اسحب الإذن'};
  }
  if (action.kind === 'export') {
    return {title: 'طلب نسخة من بياناتك؟', body: 'نجهّز نسخة من حسابك ورحلاتك وتفضيلاتك وأماكنك المؤكدة بصيغة JSON، وتنزّلها من هنا خلال 7 أيام. لا تتضمن بيانات المسافرين الآخرين.', cta: 'اطلب النسخة'};
  }
  if (action.kind === 'delete') {
    return {title: 'طلب حذف بياناتك؟', body: `يُحذف حسابك ورحلاتك وتفضيلاتك وأماكنك المؤكدة تلقائيًا بعد 7 أيام، ويمكنك إلغاء الطلب من هنا قبل ذلك. بعد التنفيذ لا يمكن التراجع، ونحتفظ فقط بسجل مختصر للطلب (نوعه وتواريخه ونتيجته) دليلًا على التنفيذ. ${view.storage.backups}`, cta: 'اطلب الحذف', danger: true};
  }
  if (action.kind === 'cancel') {
    return {title: 'إلغاء طلب الحذف؟', body: 'تبقى بياناتك كما هي، ويمكنك طلب الحذف لاحقًا.', cta: 'ألغِ الطلب'};
  }
  return null;
}

function privacyError(error) {
  if (error?.status === 409) return 'تغيّرت الحالة أو يوجد طلب مفتوح من النوع نفسه؛ حدّثناها.';
  if (error?.status === 410) return 'انتهت مدة تنزيل هذه النسخة؛ اطلب نسخة جديدة.';
  if (error?.status === 404 || error?.status === 405) return 'إدارة البيانات غير متاحة من الخادم بعد.';
  if (error?.offline) return 'لا اتصال؛ لم يُرسل الطلب.';
  return 'تعذر إرسال الطلب.';
}

const LOADING = {available: false, message: 'جارٍ تحميل بياناتك…'};

module.exports = {privacyView, confirmation, privacyError, LOADING};
