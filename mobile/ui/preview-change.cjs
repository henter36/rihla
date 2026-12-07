// The preview → accept channel shared by the lodging (#308) and fixed-appointment (#309)
// previews: a pending change per previewId, accepted once, on the revision it was made for.
const fail = (status, code) => Object.assign(new Error(code), {status, code});

function createChangePreview({path, tag, staleCode, recorded, getModel, setModel, preview, apply}) {
  const PREVIEW = new RegExp(`^/trips/[^/]+/${path}-preview$`), ACCEPT = new RegExp(`^/trips/[^/]+/${path}-accept$`);
  const pending = new Map();
  let seq = 0;
  function open(body) {
    const model = getModel(), {result, keep} = preview(body, model);
    if (!keep) return result;
    const previewId = `00000000-0000-4000-${tag}-${String(++seq).padStart(12, '0')}`;
    pending.set(previewId, {revision: model.revision, ...keep});
    return {...result, previewId};
  }
  function accept(body) {
    const model = getModel(), p = pending.get(body?.previewId);
    if (!p || body.acceptChange !== true || body.baseRevision !== model.revision || p.revision !== model.revision) throw fail(409, staleCode);
    pending.clear();
    const next = {...apply(structuredClone(model), p), revision: model.revision + 1};
    setModel(next);
    return {status: recorded, trip: {id: next.id, revision: next.revision, days: [], routes: []}, model: structuredClone(next), routeReviewRequired: true, providerMutation: false};
  }
  return {
    post(p, body) {
      if (PREVIEW.test(p)) return open(body);
      if (ACCEPT.test(p)) return accept(body);
      return undefined;
    },
  };
}
// The proposal a preview carries; its trip is not used by the screens.
const proposal = model => ({baseRevision: model.revision, next: {id: model.id, revision: model.revision, days: [], routes: []}});
module.exports = {createChangePreview, fail, proposal};
