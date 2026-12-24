// Within the already-bound itinerary, compare only explicit evidence.
// An option's display label can describe a room rather than the property.
// These are consistency checks on model claims, not external verification.
const comparable=value=>typeof value==='string'?value.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase():'';
const sameAddress=(a,b)=>Boolean(comparable(a?.address))&&comparable(a?.address)===comparable(b?.address);
function citations(place){
 return [place?.identity,place?.location].flatMap(fact=>fact?.basis==='source_reported'?fact.citations??[]:[]);
}
function propertyReferences(place,name){
 return new Set(citations(place).filter(c=>comparable(c.quote).includes(name)&&
  typeof c.url==='string'&&c.url.startsWith('https://')).map(c=>c.url));
}
export function sameGeneralPlace(left,right){
 const name=comparable(left?.name);
 if(!name||name!==comparable(right?.name))return false;
 if(sameAddress(left,right))return true;
 if(comparable(left?.address)&&comparable(right?.address))return false;
 const references=propertyReferences(left,name);
 return [...propertyReferences(right,name)].some(url=>references.has(url));
}
export function matchingGeneralHotel(place,option){
 if(!sameAddress(place,option))return false;
 const property=comparable(place?.name),description=comparable(option?.name);
 if(!property)return false;
 // A separated description can be a room/booking label; a bare substring
 // (including another hotel's longer name) is never sufficient.
 const suffix=description.startsWith(property)?description.slice(property.length):'';
 const prefix=description.endsWith(property)?description.slice(0,-property.length):'';
 if(!/^\s+[-–—|:(،,/]\s*\S/u.test(suffix)&&!/^[:(]\s*\S/u.test(suffix)&&!/[\-–—|:،,/]\s+$/u.test(prefix))return false;
 const references=propertyReferences(place,property);
 return [...propertyReferences(option,property)].some(url=>references.has(url));
}
