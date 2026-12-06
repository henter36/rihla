// Preview of «اطلب الحجز عنّي» (#196) on the proposed contract. No email is sent here:
// approving moves the request to «ننتظر الرد» and says so in the list note.
const LIST = /^\/trips\/([^/]+)\/booking-requests$/;
const MSG = /^\/trips\/([^/]+)\/booking-requests\/([^/]+)\/messages$/;
const ACT = /^\/trips\/([^/]+)\/booking-requests\/([^/]+)\/(approve|cancel)$/;
const clone = o => JSON.parse(JSON.stringify(o));
const fail = (status, message) => Object.assign(new Error(message), {status});
// Server rules (#261): replace only after a definite non-send, a decline or an alternative; the same
// slot again only after a non-send. A question or other reply may hold a place: no new request.
const failed = r => r.status === 'needs_action' && r.reason === 'delivery_failed';
function replaceable(prev, body) {
  const ok = failed(prev) || prev.status === 'declined' || (prev.status === 'needs_action' && prev.reply?.outcome === 'alternative');
  if (!ok) throw fail(409, 'لا يمكن استبدال هذا الطلب');
  if (!failed(prev) && prev.date === body.date && prev.minute === body.minute) throw fail(409, 'الموعد نفسه يحتاج تواصلًا مع المكان');
}
function holds(r) {
  if (['approved', 'dispatching', 'awaiting_reply', 'delivery_unknown', 'confirmed'].includes(r.status)) return true;
  if (r.status === 'draft') return true;
  const was = r.status === 'cancelled' ? r.closedFrom : r.status;
  return was === 'needs_action' && r.reason !== 'delivery_failed' && r.reply?.outcome !== 'alternative';
}
const CANCELLABLE = new Set(['draft', 'needs_action', 'declined', 'delivery_unknown']);

function createBookingPreview(example, tripRevision, thread) {
  const messages = thread ?? {requestId: null, items: []};
  const state = {...clone(example), seq: 0};
  const find = id => state.items.find(r => r.id === id);
  function create(body) {
    if (body?.tripRevision !== tripRevision()) throw fail(409, 'تغيّرت الرحلة');
    const target = state.requestable.find(x => x.activityId === body.activityId);
    if (!target || body.maxPrice?.currency !== target.currency) throw fail(409, 'النشاط غير قابل للطلب');
    if (state.items.some(r => r.activityId === body.activityId && ['draft', 'approved', 'dispatching', 'awaiting_reply'].includes(r.status))) throw fail(409, 'طلب قائم');
    const based = body.basedOnRequestId ? find(body.basedOnRequestId) : null;
    if (body.basedOnRequestId && !based) throw fail(404, 'طلب غير موجود');
    if (based) replaceable(based, body);
    else if (state.items.some(r => r.activityId === body.activityId && holds(r))) throw fail(409, 'قد يكون لدى المكان حجز لهذا النشاط');
    if (based) {based.status = 'cancelled'; based.revision++;}
    state.seq++;
    const r = {id: `br-p${state.seq}`, tripId: state.tripId, activityId: body.activityId, revision: 1, status: 'draft', reason: null,
      serviceType: target.serviceType, serviceName: target.serviceName, date: body.date, zone: 'Europe/Istanbul', minute: body.minute,
      windowStart: body.windowStart, windowEnd: body.windowEnd, party: body.party, maxPrice: body.maxPrice,
      basedOnRequestId: body.basedOnRequestId ?? null, createdAt: new Date().toISOString(), approvedAt: null, expiresAt: null, reply: null};
    state.items.push(r);
    return clone(r);
  }
  function act(id, verb, body) {
    const r = find(id);
    if (!r) throw fail(404, 'طلب غير موجود');
    if (body?.expectedRevision !== r.revision) throw fail(409, 'نسخة قديمة');
    if (verb === 'approve') {
      if (r.status !== 'draft' || body.confirm !== true) throw fail(409, 'لا يمكن اعتماده');
      const now = Date.now();
      Object.assign(r, {status: 'awaiting_reply', revision: r.revision + 3, approvedAt: new Date(now).toISOString(), expiresAt: new Date(now + 86400000).toISOString()});
      state.note = 'معاينة: لم يُرسل بريد فعلي.';
    } else {
      if (!CANCELLABLE.has(r.status)) throw fail(409, 'لا يمكن إلغاؤه من هنا');
      Object.assign(r, {status: 'cancelled', closedFrom: r.status, revision: r.revision + 1});
    }
    return clone(r);
  }
  return {
    get(path) {
      const msg = MSG.exec(path);
      if (msg) {
        const id = decodeURIComponent(msg[2]);
        if (!find(id)) throw fail(404, 'طلب غير موجود');
        return {requestId: id, items: messages.requestId === id ? clone(messages.items) : []};
      }
      const m = LIST.exec(path);
      if (!m) return undefined;
      if (m[1] !== state.tripId) throw fail(404, 'رحلة غير موجودة');
      const out = clone(state);
      delete out.seq;
      return {...out, tripRevision: tripRevision()};
    },
    post(path, body) {
      const m = LIST.exec(path);
      if (m) return m[1] === state.tripId ? create(body) : undefined;
      const a = ACT.exec(path);
      return a ? act(decodeURIComponent(a[2]), a[3], body) : undefined;
    },
  };
}
module.exports = {createBookingPreview};
