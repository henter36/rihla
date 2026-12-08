// #401: prepare proposals from exact station identity and original evidence.
// Candidate data is request-local; only explicit approval can save a Place ID.
// The caller supplies trusted, owner-scoped stations and source records.
import {searchPlaces} from './providers.mjs';
import {venueNeedsResolution} from './research-replay.mjs';
import {coordinates} from './routing-point.mjs';
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(x);
const txt=x=>typeof x==='string'&&x.trim().length>0;
const norm=x=>typeof x==='string'?x.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim():'';
function stationKey(dayId,stopId,label){
 return JSON.stringify([dayId,stopId,label]);
}
function stationIndex(rows){
 const result=new Map();
 for(const row of rows){
  const key=stationKey(row.dayId,row.stopId,row.label);
  const group=result.get(key)??[];
  group.push(row);
  result.set(key,group);
 }
 return result;
}
function uniqueSaved(rows){
 const ids=new Set(rows.filter(r=>id(r.placeId)).map(r=>r.placeId));
 return ids.size===1?[...ids][0]:null;
}
function original(rows){
 if(rows.length!==1)return null;
 const e=rows[0].evidence;
 if(!e||!['reservation_markup','published_source','traveler_entered'].includes(e.source))return null;
 return e;
}
function queryFor(label,locality,evidence){
 if(venueNeedsResolution(label)&&!txt(evidence?.name))return null;
 const address=evidence?.address;
 const values=[evidence?.name??label,address?.streetAddress,address?.postalCode,address?.city??locality,address?.country].filter(v=>txt(v));
 const query=[...new Set(values)].join(' ');
 return query.length&&query.length<=400?query:null;
}
function candidates(result){
 if(result?.status!=='place_candidates'||!Array.isArray(result.places))return [];
 const found=new Map();
 for(const row of result.places){
  if(!row||!id(row.placeId)||!txt(row.name)||row.name.length>300)continue;
  const address=typeof row.address==='string'&&row.address.length<=600?row.address:null;
  found.set(row.placeId,{placeId:row.placeId,name:row.name,address});
 }
 return [...found.values()];
}
function containsAddressPart(address,value){
 const part=norm(value);
 return part.length>0&&(' '+norm(address)+' ').includes(' '+part+' ');
}
function strongMatch(candidate,evidence){
 // A name or provider ranking alone does not establish identity. A
 // matching original venue name, street and postal code are stronger.
 if(!evidence||!evidence.address||!norm(evidence.name)||norm(candidate.name)!==norm(evidence.name))return false;
 const a=evidence.address;
 return containsAddressPart(candidate.address,a.streetAddress)&&containsAddressPart(candidate.address,a.postalCode)&&(!a.city||containsAddressPart(candidate.address,a.city))&&(!a.country||containsAddressPart(candidate.address,a.country));
}
function proposal(rows,evidence){
 const exact=rows.filter(row=>strongMatch(row,evidence));
 const best=exact.length===1?exact[0]:rows[0]??null;
 return {proposedPlace:best?{...best,match:exact.length===1?'matched':'uncertain',source:'provider_candidate'}:null,alternatives:rows.filter(row=>row.placeId!==best?.placeId).map(row=>({...row,match:'uncertain',source:'provider_candidate'}))};
}
function originalView(evidence){
 if(!evidence)return null;
 return {role:evidence.role??'activity',source:evidence.source,sourceRef:evidence.sourceRef??null,retention:evidence.retention??'request_only',name:evidence.name??null,iataCode:evidence.iataCode??null,address:evidence.address??null,point:coordinates(evidence.point),reviewRequired:true};
}
async function readCandidates(query,reads,search,options){
 if(!query)return [];
 if(!reads.has(query)){
  reads.set(query,Promise.resolve().then(()=>search({query},options)).then(candidates).catch(()=>[]));
 }
 return reads.get(query);
}
export async function prepareStopPlaces({stations=[],saved=[],evidence=[],destination=null}={}, {search=searchPlaces,env=process.env,fetcher=fetch}={}){
 const savedIndex=stationIndex(saved),sourceIndex=stationIndex(evidence),reads=new Map(),out=[];
 for(const station of stations){
  const {dayId,stopId,label}=station,key=stationKey(dayId,stopId,label);
  const prior=savedIndex.get(key)??[],savedId=uniqueSaved(prior);
  const source=original(sourceIndex.get(key)??[]),originalPlace=originalView(source);
  const base={dayId,stopId,label,originalPlace,savedPlaceId:savedId};
  if(savedId){out.push({...base,proposedPlace:null,alternatives:[]});continue}
  const rows=await readCandidates(queryFor(label,station.locality??destination,source),reads,search,{env,fetcher});
  out.push({...base,...proposal(rows,source)});
 }
 return {stations:out,providerRequests:reads.size};
}
