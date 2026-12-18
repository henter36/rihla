// Internal capability, not a network contract. Only a selected reference crosses the write boundary.
function checkReceipt(receipt, tripId, baseRevision, itemId) {
  if (receipt?.tripId !== tripId || !receipt?.itemId || (itemId && receipt.itemId !== itemId) ||
      !Number.isSafeInteger(receipt.revision) || receipt.revision <= baseRevision) throw new Error('wrong receipt');
}

async function readChoice(source, tripId, revision, savedId) {
  const list = await source.get(`/trips/${tripId}/wishlist`);
  if (list?.tripId !== tripId || !Number.isSafeInteger(list.revision) || list.revision < revision ||
      !list.items.some(item => item.id === savedId)) throw new Error('not confirmed');
  return list;
}

// Retain only a read operation after a valid receipt. Retrying cannot submit the selection twice.
async function saveChoice({source, tripId, baseRevision, itemId, resultId}, onReceipt) {
  if (!resultId?.trim()) throw new Error('missing result');
  const receipt = await source.wishSearch.save({tripId, baseRevision, itemId, resultId});
  checkReceipt(receipt, tripId, baseRevision, itemId);
  const {revision, itemId:savedId} = receipt;
  const read = () => readChoice(source, tripId, revision, savedId);
  onReceipt?.(read);
  return read();
}

module.exports = {saveChoice};
