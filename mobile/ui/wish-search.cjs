// Internal capability, not a network contract. Only a selected reference crosses the write boundary.
async function saveChoice({source, tripId, baseRevision, itemId, resultId}) {
  if (!resultId?.trim()) throw new Error('missing result');
  const receipt = await source.wishSearch.save({tripId, baseRevision, itemId, resultId});
  if (receipt.tripId !== tripId || !receipt.itemId || (itemId && receipt.itemId !== itemId) ||
      !Number.isSafeInteger(receipt.revision) || receipt.revision <= baseRevision) throw new Error('wrong receipt');
  const list = await source.get(`/trips/${tripId}/wishlist`);
  if (list.tripId !== tripId || !Number.isSafeInteger(list.revision) || list.revision < receipt.revision ||
      !list.items.some(item => item.id === receipt.itemId)) throw new Error('not confirmed');
  return list;
}

module.exports = {saveChoice};
