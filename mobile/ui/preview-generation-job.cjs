// Preview of the generation jobs (#320): accepted at once, «running» on the next read, then
// draft_ready; the draft itself is made by the caller exactly as the old generate did.
const fail = (status, message, code) => Object.assign(new Error(message), {status, ...(code ? {code} : {})});

function createJobPreview(makeDraft) {
  const jobs = new Map();
  function accept(body) {
    if (body?.consent !== true || typeof body.requestId !== 'string') throw fail(400, 'بيانات غير صالحة');
    const prior = jobs.get(body.requestId);
    if (prior) {
      if (JSON.stringify(prior.input) !== JSON.stringify(body)) throw fail(409, 'المعرّف نفسه بمدخل مختلف', 'GENERATION_REQUEST_ID_REUSED');
      return view(body.requestId, prior);
    }
    const job = {input: body, reads: 0};
    jobs.set(body.requestId, job);
    return view(body.requestId, job);
  }
  function view(id, job) {
    if (job.reads === 0) return {requestId: id, status: 'queued'};
    if (job.reads === 1) return {requestId: id, status: 'running', stage: 'discovery'};
    if (!job.ready) { makeDraft(job.input); job.ready = true; }
    return {requestId: id, status: 'draft_ready', draftTripId: '22222222-2222-4222-8222-222222222222', draftRevision: 1, expiresAt: new Date(Date.now() + 30 * 60000).toISOString()};
  }
  function status(id) {
    const job = jobs.get(id);
    if (!job) throw fail(404, 'NOT_FOUND', 'NOT_FOUND');
    job.reads += 1;
    return view(id, job);
  }
  return {accept, status};
}

module.exports = {createJobPreview};
