// «اطلب الحجز عنّي» (#196): the app emails the venue on the traveler's behalf — only after the
// traveler approves the exact terms, once per approval. Any alternative the venue proposes is
// always put back to the traveler; nothing is accepted, paid or shared automatically.
// Contract: GET/POST /trips/{tripId}/booking-requests, …/{id}/approve, …/{id}/cancel (proposed).
const f = require('./format.cjs');

const EXPONENT = {JPY: 0, KRW: 0, KWD: 3, BHD: 3, OMR: 3, JOD: 3};
const CURRENCY = {SAR: 'ر.س', TRY: 'ليرة', AED: 'د.إ', EUR: 'يورو', USD: 'دولار'};
const exponent = c => EXPONENT[c] ?? 2;
const currencyLabel = c => CURRENCY[c] ?? c;
function money(p) {
  if (!p || !Number.isInteger(p.minor) || !p.currency) return null;
  const v = p.minor / 10 ** exponent(p.currency);
  return `${Number.isInteger(v) ? v : v.toFixed(exponent(p.currency))} ${CURRENCY[p.currency] ?? p.currency}`;
}
// Whole-unit amount typed by the traveler → minor units; null when not a positive number.
function toMinor(text, currency) {
  const n = Number(String(text ?? '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[,٬\s]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 10 ** exponent(currency));
}
const party = n => f.arabicCount(n, {one: 'شخص واحد', two: 'شخصان', few: k => `${k} أشخاص`, many: k => `${k} شخصًا`});

const STATUS = {
  draft: {label: 'لم يُرسل بعد', tone: 'neutral'},
  approved: {label: 'اعتمدته · يُرسل الآن', tone: 'neutral'},
  dispatching: {label: 'يُرسل الآن', tone: 'neutral'},
  awaiting_reply: {label: 'أُرسل · ننتظر رد المكان', tone: 'neutral'},
  confirmed: {label: 'أكّد المكان الحجز', tone: 'ok'},
  declined: {label: 'اعتذر المكان', tone: 'warn'},
  needs_action: {label: 'يحتاج قرارك', tone: 'warn'},
  delivery_unknown: {label: 'لا نعرف إن وصل الطلب', tone: 'warn'},
  cancelled: {label: 'أُلغي', tone: 'neutral'},
};
// Newest match; written out because older Hermes builds lack Array.prototype.findLast.
function last(list, test) {
  for (let i = list.length - 1; i >= 0; i--) if (test(list[i])) return list[i];
  return undefined;
}
const ACTIVE = new Set(['draft', 'approved', 'dispatching', 'awaiting_reply', 'confirmed', 'needs_action', 'delivery_unknown']);
const ATTENTION = new Set(['draft', 'needs_action', 'delivery_unknown', 'declined']);

function flexText(r) {
  return r.windowStart === r.windowEnd ? null : `مرونة ${f.clock(r.windowStart)}–${f.clock(r.windowEnd)}`;
}
function termLines(r) {
  return [
    {label: 'المكان', value: r.serviceName},
    {label: 'الموعد', value: [f.dayDate(r.date), f.clock(r.minute), flexText(r)].filter(Boolean).join(' · ')},
    {label: 'العدد', value: party(r.party)},
    {label: 'أقصى سعر إجمالي', value: money(r.maxPrice)},
  ];
}
function alternativeText(reply, r) {
  const parts = [
    reply.date && reply.date !== r.date ? f.dayDate(reply.date) : null,
    reply.minute != null ? `الساعة ${f.clock(reply.minute)}` : null,
    reply.party != null && reply.party !== r.party ? party(reply.party) : null,
    reply.price ? `بـ${money(reply.price)} إجمالًا` : null,
  ].filter(Boolean);
  return parts.length ? `اقترح المكان: ${parts.join(' · ')}` : 'اقترح المكان بديلًا لم نفهم تفاصيله؛ اقرأ رده.';
}
// The alternative becomes new terms only if every part is known; otherwise the traveler re-enters.
function alternativeTerms(reply, r) {
  if (reply?.outcome !== 'alternative' || reply.minute == null) return null;
  const minute = reply.minute;
  const maxPrice = reply.price && reply.price.currency === r.maxPrice.currency && reply.price.minor > r.maxPrice.minor ? reply.price : r.maxPrice;
  return {date: reply.date ?? r.date, minute, windowStart: minute, windowEnd: minute, party: reply.party ?? r.party, maxPrice, basedOnRequestId: r.id, avoid: {date: r.date, minute: r.minute}};
}
// Closing a request that already reached the venue is local only (server #256): never «ألغِ».
const LOCAL_ONLY = 'الإغلاق هنا لا يلغي شيئًا لدى المكان.';
const CHOICE = {
  accept: {id: 'accept', label: 'اقبل البديل وراجِعه', primary: true},
  other: {id: 'other', label: 'اطلب موعدًا آخر'},
  retry: {id: 'retry', label: 'راجِع وأعد الإرسال', primary: true},
  cancel: {id: 'cancel', label: 'ألغِ الطلب'},
  close: {id: 'cancel', label: 'أغلق الطلب هنا'},
  approve: {id: 'approve', label: 'اعتمد وأرسل', primary: true},
};
function needsAction(r) {
  if (r.reason === 'delivery_failed') return {text: 'لم يُرسل الطلب. لن نعيد المحاولة دون اعتمادك.', choices: [CHOICE.retry, CHOICE.close]};
  const reply = r.reply;
  const notes = [
    reply?.requiresPayment ? 'يطلب المكان دفعًا مسبقًا؛ الدفع يتم مباشرة معه خارج التطبيق.' : null,
    reply?.extraDataRequested ? 'يطلب المكان بيانات إضافية؛ لا نشاركها عنك. تواصل معه مباشرة إن رغبت.' : null,
  ].filter(Boolean);
  if (reply?.outcome === 'alternative') {
    const alt = alternativeTerms(reply, r);
    return {text: alternativeText(reply, r), notes, alternative: alt, choices: [alt ? CHOICE.accept : null, CHOICE.other, CHOICE.close].filter(Boolean)};
  }
  // A question or a confirmation on other terms may already hold a place for the traveler, so the
  // app sends nothing new for this activity (server #261); the traveler answers the venue directly.
  const direct = 'ردّ عليه مباشرة من بريدك؛ قد يكون حجز لك موعدًا، فلن نرسل طلبًا جديدًا لهذا النشاط.';
  const text = reply?.outcome === 'question' ? `سأل المكان سؤالًا. اقرأ رده، ثم ${direct}` : `وصل رد لا يطابق شروطك تمامًا ولم نقبله عنك. ${direct}`;
  return {text, notes: [...notes, LOCAL_ONLY], choices: [CHOICE.close]};
}
function stateDetail(r) {
  switch (r.status) {
    case 'draft': return {text: 'لن يُرسل شيء قبل اعتمادك.', choices: [CHOICE.approve, CHOICE.cancel]};
    case 'awaiting_reply': return {text: 'أرسلنا بريدًا باسم رِحلة بهذه الشروط فقط. سننبهك عند وصول الرد.', choices: []};
    case 'confirmed': return {text: r.reply?.price ? `السعر الإجمالي حسب رد المكان: ${money(r.reply.price)}. الدفع مباشرة مع المكان.` : 'الدفع مباشرة مع المكان.', choices: []};
    case 'declined': return {text: 'لا توفر بهذه الشروط.', choices: [CHOICE.other]};
    case 'delivery_unknown': return {text: 'تعذر التأكد من وصول البريد. لن نعيد الإرسال تلقائيًا كي لا يتكرر الحجز.', notes: [LOCAL_ONLY], choices: [CHOICE.close]};
    case 'needs_action': return needsAction(r);
    default: return {text: null, choices: []};
  }
}
// #263: a kept copy of our email is not proof it was sent. «أرسلنا» only once the mail provider
// accepted it (the request moved on to awaiting a reply or got one); otherwise say what is known.
const SENT = new Set(['awaiting_reply', 'confirmed', 'declined']);
function sentState(r) {
  if (!r) return 'unknown';
  if (r.reply || SENT.has(r.status)) return 'sent';
  if (r.status === 'delivery_unknown') return 'unconfirmed';
  if (r.status === 'needs_action' && r.reason === 'delivery_failed') return 'not_sent';
  if (r.status === 'approved' || r.status === 'dispatching') return 'sending';
  return 'unknown';
}
const SENT_TITLE = {sent: 'أرسلنا باسم رِحلة', unconfirmed: 'نص رسالتنا · لا نعرف إن أُرسلت', not_sent: 'نص رسالتنا · لم تُرسل', sending: 'نص رسالتنا · يُرسل الآن', unknown: 'نص رسالتنا'};
function readLabel(r) {
  if (r.status === 'draft') return null;
  if (r.reply) return 'اقرأ رد المكان';
  return sentState(r) === 'sent' ? 'اقرأ الرسالة المرسلة' : 'اقرأ نص رسالتنا';
}
function requestCard(r) {
  const st = STATUS[r.status] ?? {label: 'حالة غير معروفة', tone: 'neutral'};
  const d = stateDetail(r);
  return {id: r.id, revision: r.revision, status: r.status, label: st.label, tone: st.tone, lines: termLines(r), text: d.text, notes: d.notes ?? [], alternative: d.alternative ?? null, choices: d.choices,
    read: readLabel(r)};
}

// What the activity card shows: the latest live request, else «اطلب الحجز عنّي» when the server
// has a verified recipient for this activity, else nothing (no button without a working action).
function activityBooking(list, activityId) {
  if (!list || !activityId) return null;
  const mine = (list.items ?? []).filter(r => r.activityId === activityId);
  const live = last(mine, r => ACTIVE.has(r.status)) ?? last(mine, r => r.status === 'declined');
  if (live) return {state: 'request', card: requestCard(live)};
  const target = (list.requestable ?? []).find(x => x.activityId === activityId);
  if (!target) return null;
  return {state: 'can_request', title: 'اطلب الحجز عنّي', note: `نراسل ${target.serviceName} بالبريد باسم رِحلة بعد اعتمادك للشروط. لا دفع ولا مشاركة لبياناتك.`};
}

const FLEX = [{id: 0, label: 'بالضبط'}, {id: 30, label: '± 30 دقيقة'}, {id: 60, label: '± ساعة'}];
function initialForm({list, activityId, item, day, from}) {
  const target = (list?.requestable ?? []).find(x => x.activityId === activityId);
  if (!target) return null;
  const minute = from?.minute ?? item?.start ?? 720;
  return {activityId, serviceName: target.serviceName, currency: target.currency, date: from?.date ?? day?.date,
    minute, flex: from ? 0 : 30, party: from?.party ?? target.defaultParty,
    price: from?.maxPrice ? String(from.maxPrice.minor / 10 ** exponent(target.currency)) : '', basedOnRequestId: from?.basedOnRequestId ?? null, avoid: from?.avoid ?? null};
}
function check(form) {
  if (!form?.date) return 'لا نعرف تاريخ النشاط.';
  if (!Number.isInteger(form.party) || form.party < 1 || form.party > 100) return 'اختر عدد الأشخاص.';
  if (toMinor(form.price, form.currency) == null) return 'اكتب أقصى سعر إجمالي تقبله؛ لن نوافق على أعلى منه.';
  // After a decline or an alternative the same slot again needs the venue, not a new request (#261).
  if (form.avoid && form.avoid.date === form.date && form.avoid.minute === form.minute) return 'اختر وقتًا مختلفًا عن طلبك السابق.';
  return null;
}
function buildCreate(form, tripRevision) {
  const err = check(form);
  if (err) return {error: err};
  return {body: {activityId: form.activityId, tripRevision, date: form.date, minute: form.minute,
    windowStart: Math.max(0, form.minute - form.flex), windowEnd: Math.min(1439, form.minute + form.flex), party: form.party,
    maxPrice: {minor: toMinor(form.price, form.currency), currency: form.currency}, basedOnRequestId: form.basedOnRequestId ?? null}};
}
// The approval screen: the exact terms the email will carry, and what will and will not happen.
function approvalView(r) {
  return {title: 'راجع الطلب قبل الإرسال', lines: termLines(r),
    promises: ['نرسل بريدًا واحدًا للمكان باسم رِحلة بهذه الشروط فقط.', 'لا ندفع عنك، ولا نشارك اسمك أو هاتفك أو أي مستند.', 'إن اقترح المكان بديلًا نسألك قبل أي خطوة.'],
    cta: 'اعتمد وأرسل', revision: r.revision};
}

// «يحتاج إجراء منك»: requests waiting on the traveler, by activity title from the program.
function attentionItems(list, model) {
  const title = id => (model?.days ?? []).flatMap(d => d.items).find(i => i.activityId === id)?.title;
  return (list?.items ?? []).filter(r => ATTENTION.has(r.status)).map(r => ({
    id: `br:${r.id}`, kind: 'booking_request', title: `طلب حجز · ${title(r.activityId) ?? r.serviceName}`,
    detail: STATUS[r.status].label, cta: 'افتح', tone: 'warn', target: {activityId: r.activityId},
  }));
}
// Owner decision (#196): the emails are kept. Shown as plain text, in their own direction;
// the decision still rests on the approved fields, never on what the text says.
const RTL = new Set(['ar', 'fa', 'he', 'ur']);
function messagesView(data, request = null) {
  const sent = SENT_TITLE[sentState(request)];
  const items = (data?.items ?? []).map(m => ({
    id: m.id, title: m.direction === 'sent' ? sent : 'رد المكان', when: f.shortDate(String(m.at).slice(0, 10)),
    subject: m.subject, text: m.text, rtl: RTL.has(String(m.language ?? '').split('-')[0]),
  }));
  return {items, empty: items.length ? null : 'لا رسائل محفوظة لهذا الطلب بعد.',
    note: 'نص الرسائل كما وصلت. ما نعتمده هو الشروط أعلاه، ولن نتصرف بناءً على ما يطلبه النص.'};
}
// «اطلب موعدًا آخر» / «راجِع وأعد الإرسال»: the previous terms, replacing that request. Only a
// definite non-send may retry the same slot.
function replacementFrom(r) {
  const retry = r.status === 'needs_action' && r.reason === 'delivery_failed';
  return {date: r.date, minute: r.minute, party: r.party, maxPrice: r.maxPrice, basedOnRequestId: r.id, avoid: retry ? null : {date: r.date, minute: r.minute}};
}
function bookingError(e) {
  if (e?.status === 409) return 'تغيّر البرنامج أو الطلب منذ فتحته. أعد فتح النشاط وحاول مرة أخرى.';
  if (e?.status === 404 || e?.status === 405) return 'طلب الحجز عنك غير متاح على هذا الخادم بعد.';
  return 'تعذر إتمام الطلب الآن. لم يُرسل شيء.';
}

module.exports = {replacementFrom, messagesView, currencyLabel, money, toMinor, FLEX, requestCard, activityBooking, initialForm, check, buildCreate, approvalView, attentionItems, alternativeTerms, bookingError};
