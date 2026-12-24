// Within the already-bound itinerary, compare only explicit evidence.
// An option's display label can describe a room rather than the property.
// These are consistency checks on model claims, not external verification.
const comparable=value=>typeof value==='string'?value.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase():'';
const sameAddress=(a,b)=>Boolean(comparable(a?.address))&&comparable(a?.address)===comparable(b?.address);
function identityReferences(place){
 const fact=place?.identity;
 const citations=fact?.basis==='source_reported'?fact.citations??[]:[];
 // The citation itself must agree, not just a URL or the language of a
 // display name. A source quote may be English and the label Arabic.
 return new Set(citations.filter(c=>typeof c.url==='string'&&c.url.startsWith('https://')&&
  typeof c.quote==='string'&&c.quote.trim()).map(c=>JSON.stringify([c.url,c.quote])));
}
function sharedIdentity(left,right){
 const references=identityReferences(left);
 return [...identityReferences(right)].some(ref=>references.has(ref));
}
export function sameGeneralPlace(left,right){
 const name=comparable(left?.name);
 if(!name||name!==comparable(right?.name))return false;
 if(sameAddress(left,right))return true;
 if(comparable(left?.address)&&comparable(right?.address))return false;
 return sharedIdentity(left,right);
}
function describedProperty(property,description){
 if(!property)return false;
 // A separated description can be a room/booking label; a bare substring
 // (including another hotel's longer name) is never sufficient.
 const suffix=description.startsWith(property)?description.slice(property.length):'';
 const prefix=description.endsWith(property)?description.slice(0,-property.length):'';
 return /^\s+[-–—|:(،,/]\s*\S/u.test(suffix)||/^[:(]\s*\S/u.test(suffix)||/[-–—|:،,/]\s+$/u.test(prefix);
}
export function matchingGeneralHotel(place,option){
 if(!sameAddress(place,option))return false;
 const left=comparable(place?.name),right=comparable(option?.name);
 return (describedProperty(left,right)||describedProperty(right,left))&&sharedIdentity(place,option);
}
export function sameGeneralHotelBoundary(left,right,hotel){
 if(sameGeneralPlace(left,right))return true;
 // Only the already selected, date-bound property may bridge descriptive
 // labels. All three addresses must agree. Two proved links connect the
 // three claims even when one boundary cites the main endpoint's source
 // rather than the selected hotel's source; one link alone never suffices.
 if(!sameAddress(left,hotel)||!sameAddress(right,hotel))return false;
 const proven=(a,b)=>sameGeneralPlace(a,b)||matchingGeneralHotel(a,b);
 return [proven(left,hotel),proven(right,hotel),proven(left,right)].filter(Boolean).length>=2;
}
