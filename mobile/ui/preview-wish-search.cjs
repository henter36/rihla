// Synthetic catalogue confined to the development session. No provider or HTTP calls.
const {WISHLIST_LIMIT} = require('./wishlist-model.cjs');
const places = [
  {name:'متحف الألعاب', address:'حي الألعاب، إسطنبول', id:'toys'},
  {name:'متحف البحر', address:'ساحة الميناء، إسطنبول', id:'sea'},
  {name:'جولة بحرية عند الغروب', address:'رصيف كاراكوي، إسطنبول', id:'boat'},
  {name:'حديقة الميناء', address:'شارع الميناء، إسطنبول', id:'garden'},
];
function createWishSearch(read, write) {
  const refs = new Map();
  const linked = new Map([['w-1','toys']]);
  let seq = 0;
  const contains = place => read().items.some(item => linked.get(item.id) === place.id);
  function validate(list, tripId, baseRevision) {
    if (tripId !== list.tripId || baseRevision !== list.revision) throw new Error('stale');
  }
  function select(list, resultId, itemId) {
    const place = refs.get(resultId);
    if (!place || contains(place)) throw new Error('expired or duplicate');
    if (itemId && (!list.items.some(i => i.id === itemId) || linked.has(itemId))) throw new Error('invalid match');
    if (!itemId && list.items.length >= WISHLIST_LIMIT) throw new Error('full');
    return place;
  }
  return {
    needsMatch: id => !linked.has(id),
    async search({tripId, baseRevision, query}) {
      validate(read(), tripId, baseRevision);
      refs.clear();
      const term = query.trim();
      if (!term) return [];
      return places.filter(p => (p.name+' '+p.address).includes(term)).map(place => {
        const resultId = 'preview-result-'+(++seq);
        refs.set(resultId,place);
        return {resultId,name:place.name,address:place.address,duplicate:contains(place)};
      });
    },
    async save({tripId, baseRevision, itemId, resultId}) {
      const list = read();
      validate(list,tripId,baseRevision);
      const place = select(list,resultId,itemId);
      const identity = {title:place.name,place:place.address,candidateId:null,source:'discovery'};
      const revision = baseRevision+1;
      const id = itemId ?? 'wish-search-'+revision;
      const items = itemId ? list.items.map(i => i.id === id ? {...i,...identity} : i)
        : [...list.items,{...identity,id,note:null,duration:null,addedAt:new Date().toISOString()}];
      linked.set(id,place.id);
      refs.clear();
      write({...list,items,revision});
      return {tripId,itemId:id,revision};
    },
  };
}
module.exports = {createWishSearch};
