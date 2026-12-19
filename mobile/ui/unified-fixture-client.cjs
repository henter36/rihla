// The flexible plan's test transport (#615, proposed; owner approved 14 Dec on condition that the
// next round adds suggested dates and estimated prices, v28). Synthetic test servers only: nothing
// here is a booking, and a result whose fate is unknown is never retried as a new request.
// Pure, so it is tested alone; the shell gives it its source.
const uc = require('./unified-trip-client.cjs');

const BASE = '/unified-trip-fixture';
function fixtureApi(source) {
  return {
    start: body => source.post(`${BASE}/requests`, body),
    recover: body => source.post(`${BASE}/recover`, body),
    save: body => source.post(`${BASE}/save`, body),
    list: () => source.get(`${BASE}/trips`),
    read: id => source.get(`${BASE}/trips/${encodeURIComponent(id)}`),
  };
}

// One request id per traveler request, kept across retries and recovery (RFC 4122 v4 shape).
function newRequestId(random = Math.random) {
  const h = Array.from({length: 32}, () => Math.floor(random() * 16).toString(16));
  h[12] = '4';
  h[16] = '89ab'[Math.floor(random() * 4)];
  const s = h.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

// The body: the request with its consent. The reference names the consent the traveler gave on
// this device; the server decides whether the context is authorized (403 otherwise).
function requestBody(req, account, requestId) {
  if (!req.consent?.digest) return {ok: false, errors: [{key: 'consent', text: 'لم تُرسل هذه البيانات بعد؛ اضغط «أعدّ رحلتي».'}]};
  return uc.toUnifiedRequest(req, account, {requestId, authorizationRef: `consent:${req.consent.digest}`});
}

const UNKNOWN = 'لا نعرف بعد إن اكتمل إعداد الخطة. استرجعها بالطلب نفسه؛ لن نبدأ بحثًا جديدًا.';
// The attempt envelope as the screen shows it. A mismatched request id is not shown.
function attemptView(envelope, requestId) {
  if (!envelope || envelope.requestId !== requestId) return {kind: 'invalid', text: 'وصل رد لا يخص هذا الطلب؛ لم يُحفظ شيء.'};
  if (envelope.status === 'draft_ready') {
    const o = envelope.outcome, view = uc.flexiblePlanView(o);
    if (!view || o.requestId !== requestId) return {kind: 'invalid', text: 'لم تصل خطة مرنة صالحة؛ لم يُحفظ شيء.'};
    return {kind: 'plan', view, save: {requestId, draftId: o.draftId, resultRevision: o.revision, tripId: null, baseRevision: null}};
  }
  if (envelope.status === 'clarification') return {kind: 'clarification', questions: envelope.outcome.questions.map(q => ({field: q.field, text: q.question, reason: q.reason}))};
  if (envelope.status === 'saved') return {kind: 'saved', tripId: envelope.tripId};
  if (envelope.status === 'unknown_outcome') return {kind: 'unknown', text: UNKNOWN};
  if (envelope.status === 'unavailable') return {kind: 'unavailable', text: 'تعذّر إعداد الخطة لهذا الطلب. لم يُحفظ شيء، ويمكنك تحديد التاريخين.'};
  return {kind: 'invalid', text: 'حالة غير معروفة؛ لم يُحفظ شيء.'};
}

// Transport errors (#615): fixed codes, translated here; never the server's raw text.
const ERRORS = {
  INVALID_REQUEST: 'لم يقبل الخادم شكل الطلب؛ لم يُحفظ شيء.',
  SESSION_NOT_LIVE: 'انتهت جلسة الاختبار. اتصل بالخادم من جديد.',
  CONTEXT_NOT_AUTHORIZED: 'لم تُقبل الموافقة لهذا الطلب. راجع القيم ووافق من جديد.',
  REQUEST_CONFLICT: 'تغيّر الطلب أو الخطة منذ آخر عرض. استرجعها ثم أعد المحاولة.',
};
// recoverable: a retry may only read back the same request, never start a new search.
function errorView(e, step = 'start') {
  const code = e?.body?.error ?? e?.code;
  // A lost save answer: the plan may be saved already. Saving again returns the same trip (#626).
  if (step === 'save' && (e?.status === 503 || e?.offline)) return {kind: 'unknown', text: 'لا نعرف إن حُفظت الخطة. احفظها مرة أخرى؛ لن تتكرر في «رحلاتي».'};
  if (e?.status === 503 || code === 'FIXTURE_UNAVAILABLE' || e?.offline) return {kind: 'unknown', text: UNKNOWN, recoverable: true};
  // Not registered on this server, or refused by the device-test server (as shell-load treats it).
  if (e?.status === 404 || e?.status === 405 || code === 'FIXTURE_OPERATION_BLOCKED') {
    return {kind: 'missing', text: step === 'start' ? 'إعداد الخطة المرنة غير متاح على هذا الخادم بعد؛ لم يُحفظ شيء. يمكنك تحديد التاريخين.' : 'لم نجد هذا الطلب على الخادم؛ لم يُحفظ شيء.'};
  }
  return {kind: 'error', text: ERRORS[code] ?? 'تعذّر الاتصال بالخادم؛ لم يُحفظ شيء.', recoverable: code === 'REQUEST_CONFLICT'};
}

// Saved flexible plans for «رحلاتي» and «البداية»: no dates yet, so they are listed apart from dated trips.
function savedList(list) {
  return (list?.trips ?? []).filter(t => t.kind === 'flexible').map(t => {
    // v28 (#618): suggested dates are shown as suggested, never as the trip's dates.
    const sd = uc.suggestedView(t.suggestedDates);
    return {id: t.id, title: t.destination?.value ?? 'خطة بلا وجهة بعد', text: sd ? `تواريخ مقترحة · ${sd.range}` : 'خطة مرنة · التواريخ لم تُحدد بعد', suggested: sd ? sd.range : null};
  });
}
// A saved flexible trip read back (no new search): the same plan view.
function savedView(saved) {
  return saved?.kind === 'flexible' ? {title: saved.context.destination.value ?? 'خطة مرنة', plan: uc.flexiblePlanView(saved)} : null;
}

// #320 for the flexible plan: the request in flight is kept on the device with the pending record
// (60 minutes, nt.readPending), so reopening the app reads the same request back, never a new search.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function flexibleResume(record) {
  const body = record?.flexible?.body;
  if (!UUID.test(record?.requestId ?? '') || body?.requestId !== record.requestId || body.intent !== 'plan' || !body.context) return null;
  return {requestId: record.requestId, body, destination: body.context.destination?.value ?? record.destination ?? ''};
}

// The label beside a result, from health.providerResponses (#633). A live model's answer is an
// estimate whose places and prices nobody has checked yet; test data is not a search at all.
const SOURCE_NOTES = {
  'operator-pilot': {tone:'info',text:'معايرة عامة محدودة، وقد تكون النتيجة من تقرير سابق. لا يثبت وضع الخادم اتصالًا حيًا أو توفرًا أو سعرًا.'},
  'operator-pilot-test': {tone:'info',text:'معايرة بمزوّد اختبار اصطناعي محقون؛ لا بحث حي ولا أسعار مؤكدة.'},
  live_public_pilot: {tone: 'info', text: 'نتيجة من نموذج حي في تجربة محدودة. أماكنها وأسعارها تقديرية، ولم يتحقق منها أحد بعد.'},
  injected_test: {tone: 'info', text: 'نتيجة اختبار اصطناعية، وليست بحثًا حقيقيًا. لا تستخدمها للسفر.'},
  synthetic: {tone: 'info', text: 'نتيجة اختبار اصطناعية، وليست بحثًا حقيقيًا. لا تستخدمها للسفر.'},
  saved_public_report: {tone: 'info', text: 'نتيجة محفوظة من تقرير تجربة سابقة، وليست بحثًا جديدًا.'},
};
const sourceNote = source => SOURCE_NOTES[source] ?? null;

module.exports = {sourceNote, flexibleResume, fixtureApi, newRequestId, requestBody, attemptView, errorView, savedList, savedView, BASE};
