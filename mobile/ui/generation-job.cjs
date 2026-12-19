// Following a new trip's preparation (#320, contract GenerationJobStatus). The request is accepted
// at once and kept by the server; the screen only reads its state, never asks to search again.
const STAGE = {
  acceptance: 'استلمنا طلبك',
  discovery: 'نبحث عن الأنشطة',
  verification: 'نتحقق من المصادر',
  planning: 'نرتب الأيام',
  persisting: 'نحفظ المسودة',
};
const WAIT = 'يمكنك إغلاق الشاشة؛ الطلب محفوظ ونكمله، وتجده في «رحلاتي».';
const STOP = {
  unknown_outcome: 'لا نعرف إن اكتمل الإعداد. لن نعيد البحث تلقائيًا كي لا يتكرر؛ ابدأ من جديد إن أردت.',
  blocked: 'تعذر إعداد برنامج بهذه المدخلات. راجعها وابدأ من جديد.',
  unavailable: 'المسودة لم تعد متاحة: انتهت مدتها أو حُذفت. ابدأ من جديد.',
};

// Polling while the screen is open: 5 s, growing by half each time, at most 30 s.
function pollDelay(n) {
  return Math.min(30000, Math.round(5000 * 1.5 ** Math.max(0, n)));
}

// A server without the jobs route (the development server) answers 404 with its own message.
// The jobs route itself never answers 404 to POST, and answers 404 NOT_FOUND to an unknown request.
function routeMissing(e) {
  return e?.status === 404 && e.code !== 'NOT_FOUND';
}

const verify = () => ({kind: 'verify', text: 'لم تتضح نتيجة الإعداد. استرجع الطلب السابق للتحقق دون بحث جديد.'});

function jobOutcome(status, wholeJourney = false) {
  switch (status?.status) {
    case 'queued': return {kind: 'wait', stage: STAGE.acceptance, text: WAIT};
    case 'running': return {kind: 'wait', stage: STAGE[status.stage] ?? 'نعمل على برنامجك', text: WAIT};
    case 'draft_ready': return {kind: 'draft'};
    case 'saved':
      if (wholeJourney && (typeof status.savedTripId !== 'string' || !status.savedTripId.trim())) return verify();
      return {kind: 'saved', tripId: status.savedTripId};
    case 'blocked':
    case 'unavailable': return {kind: 'stop', text: STOP[status.status]};
    default: return wholeJourney ? verify() : {kind: 'stop', text: STOP.unknown_outcome};
  }
}

const NOT_FOUND = 'لم نجد هذا الطلب. ربما انتهت مدته؛ ابدأ رحلة جديدة.';

module.exports = {STAGE, pollDelay, routeMissing, jobOutcome, NOT_FOUND};
