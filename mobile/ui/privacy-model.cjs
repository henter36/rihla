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

function requestView(r) {
  const st = REQUEST_STATUS[r.status] ?? {label: r.status, tone: 'neutral'};
  return {id: r.id, title: KIND[r.kind] ?? r.kind, status: st, date: f.shortDate(r.createdAt.slice(0, 10)), note: r.note};
}

function privacyView(summary) {
  if (!summary) return {available: false, message: 'إدارة البيانات غير متاحة من الخادم بعد. لطلب نسخة من بياناتك أو حذفها تواصل مع الدعم.'};
  const requests = [...summary.requests].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const open = kind => requests.some(r => r.kind === kind && OPEN.has(r.status));
  return {
    available: true,
    storage: summary.storage,
    categories: summary.categories.map(c => ({id: c.id, label: c.label, detail: `${c.purpose} · يُحتفظ بها: ${c.retention}`})),
    integrations: summary.integrations.map(integrationView),
    noIntegrations: summary.integrations.length === 0 ? 'لا تكاملات مفعّلة.' : null,
    requests: requests.map(requestView),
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
    return {title: 'طلب نسخة من بياناتك؟', body: 'نجهّز نسخة من بيانات حسابك ورحلاتك، ونبلغك هنا بحالة الطلب. لا تتضمن بيانات المسافرين الآخرين.', cta: 'اطلب النسخة'};
  }
  if (action.kind === 'delete') {
    return {title: 'طلب حذف بياناتك؟', body: `يُراجَع الطلب ثم تُحذف بيانات حسابك ورحلاتك ولا يمكن التراجع بعد التنفيذ. ${view.storage.backups}`, cta: 'اطلب الحذف', danger: true};
  }
  return null;
}

function privacyError(error) {
  if (error?.status === 409) return 'تغيّرت الحالة أو يوجد طلب مفتوح من النوع نفسه؛ حدّثناها.';
  if (error?.status === 404 || error?.status === 405) return 'إدارة البيانات غير متاحة من الخادم بعد.';
  if (error?.offline) return 'لا اتصال؛ لم يُرسل الطلب.';
  return 'تعذر إرسال الطلب.';
}

const LOADING = {available: false, message: 'جارٍ تحميل بياناتك…'};

module.exports = {privacyView, confirmation, privacyError, LOADING};
