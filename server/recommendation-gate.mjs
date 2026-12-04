// Optional local policy gate. Identity resolution is a trusted, synchronous
// registry operation, never inferred from a matching name or model output.
// Unknown identities remain unverified; configured gate failures stop new
// recommendation delivery instead of silently bypassing an active decision.
const fail=()=>Object.assign(Error('RECOMMENDATION_GATE_UNAVAILABLE'),{code:'RECOMMENDATION_GATE_UNAVAILABLE',status:503});
const text=x=>typeof x==='string'&&x.length>0&&x.length<=500&&!/[\x00-\x1f\x7f]/.test(x);
const publicId=x=>typeof x==='string'&&/^(venue|session):[a-f0-9]{64}$/.test(x);
function url(x){try{const u=new URL(x);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash?u.href:null}catch{return null}}
export function createRecommendationGate({index,resolveResearch,resolveNearby}={}){
 if(typeof index?.recommendationEligibility!=='function'||typeof resolveResearch!=='function'||typeof resolveNearby!=='function')throw fail();
 function check(resolve,identity){
  try{
   const ids=resolve(Object.freeze(identity));
   if(ids===null||ids===undefined)return 'unknown';
   if(!Array.isArray(ids)||ids.length>8||!ids.every(publicId))throw fail();
   let known=false;
   for(const id of new Set(ids)){
    const status=index.recommendationEligibility(id)?.status;
    if(status==='excluded')return 'excluded';
    if(status==='not_excluded')known=true;
    else if(status!=='unknown')throw fail();
   }
   return known?'not_excluded':'unknown';
  }catch{throw fail()}
 }
 return Object.freeze({
  research(card){
   if(!text(card?.name)||!text(card?.place))return 'unknown';
   const sourceUrls=[...new Set([card.source?.url,...(Array.isArray(card.sources)?card.sources.slice(0,12).map(s=>s?.url):[]),...(Array.isArray(card.fields)?card.fields.slice(0,100).map(s=>s?.url):[])].map(url).filter(Boolean))].slice(0,12);
   // No personal dates, coordinates, full query or preferences are passed.
   // Without grounded public evidence, never attempt name-only suppression.
   if(!sourceUrls.length)return 'unknown';
   return check(resolveResearch,{name:card.name,place:card.place,sourceUrls:Object.freeze(sourceUrls)});
  },
  nearby(placeId){
   if(typeof placeId!=='string'||!/^[A-Za-z0-9_-]{1,256}$/.test(placeId))return 'unknown';
   // Transient provider identity only. No persistence, hash or raw address.
   return check(resolveNearby,{provider:'Google Maps',placeId});
  }
 });
}
