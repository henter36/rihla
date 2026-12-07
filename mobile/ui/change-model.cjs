// Accepting a previewed local change (lodging #308, fixed appointment #309): only a preview that
// can be accepted, made on this revision, saving nothing yet and changing nothing at any provider.
function acceptanceFor(model, preview, status) {
  if (preview?.status !== status || preview.canAccept !== true || preview.saved !== false || preview.providerMutation !== false) return null;
  if (preview.proposal?.baseRevision !== model.revision || typeof preview.previewId !== 'string') return null;
  return {previewId: preview.previewId, baseRevision: model.revision, acceptChange: true};
}
module.exports = {acceptanceFor};
