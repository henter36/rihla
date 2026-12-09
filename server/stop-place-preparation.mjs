// #401: prepare proposals from exact station identity and original evidence.
// Candidate data is request-local; only explicit approval can save a Place ID.
// The caller supplies trusted, owner-scoped stations and source records.
import {searchPlaces} from './providers.mjs';
import {preparedPlaceLanguage} from './place-search-language.mjs';
import {venueNeedsResolution} from './research-replay.mjs';
import {coordinates} from './routing-point.mjs';
import {straightLineMeters} from './research-geography.mjs';
// Provisional matching tolerance, not proof of an entrance or a search cap.
export const PREPARED_POINT_TOLERANCE_METERS=100;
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
 const found=new Map();
 let consistent=true;
 for(const row of result.places){
  if(!row||!id(row.placeId)||!txt(row.name)||row.name.length>300){consistent=false;continue}
  const address=typeof row.address==='string'&&row.address.length<=600?row.address:null;
  const candidate={placeId:row.placeId,name:row.name,address,point:coordinates(row.point)};
  const prior=found.get(row.placeId);
  if(prior&&JSON.stringify(prior)!==JSON.stringify(candidate)){consistent=false;continue}
  found.set(row.placeId,candidate);
 }
 return {rows:[...found.values()],consistent};
}
function containsAddressPart(address,value){
 const part=norm(value);
 return part.length>0&&(' '+norm(address)+' ').includes(' '+part+' ');
}
function addressConsistent(candidate,evidence){
 const a=evidence.address;
 return !a||['streetAddress','postalCode','city','region','country'].every(key=>!a[key]||containsAddressPart(candidate.address,a[key]));
}
function strongMatch(candidate,evidence){
 if(!evidence||!norm(evidence.name)||norm(candidate.name)!==norm(evidence.name)||!addressConsistent(candidate,evidence))return false;
 const originalPoint=coordinates(evidence.point);
 // If a source publishes a point, a geographically conflicting candidate
 // cannot be rescued by a textual match. Missing provider point is uncertain.
 if(originalPoint)return !!candidate.point&&straightLineMeters(originalPoint,candidate.point)<=PREPARED_POINT_TOLERANCE_METERS;
 return !!evidence.address?.streetAddress&&!!evidence.address?.postalCode;
}
function view(row,match){
 return {placeId:row.placeId,name:row.name,address:row.address,match,source:'provider_candidate'};
}
function proposal(rows,evidence,complete){
 const exact=rows.filter(row=>strongMatch(row,evidence));
 const unique=complete&&exact.length===1,best=exact.length===1?exact[0]:rows[0]??null;
 const match=unique?'matched':'uncertain';
 return {proposedPlace:best?view(best,match):null,alternatives:rows.filter(row=>row.placeId!==best?.placeId).map(row=>view(row,'uncertain'))};
}
function originalView(evidence){
 if(!evidence)return null;
 return {role:evidence.role??'activity',source:evidence.source,sourceRef:evidence.sourceRef??null,retention:evidence.retention??'request_only',name:evidence.name??null,iataCode:evidence.iataCode??null,address:evidence.address??null,point:coordinates(evidence.point),reviewRequired:true};
}
function searchOutcome(result){
 if(result?.status!=='place_candidates'||!Array.isArray(result.places))return {status:'provider_failed',rows:[],complete:false};
 const {rows,consistent}=candidates(result),complete=result.complete===true&&result.providerFailed!==true&&consistent;
 let status='incomplete';
 if(result.providerFailed===true)status='provider_failed';
 else if(complete)status=rows.length?'found':'no_matches';
 return {status,rows,complete};
}
async function searchWithCount(query,search,options){
 let dispatched=0;
 try{
  const result=await search({query},{...options,includeLocation:true,onTransportAttempt:()=>{dispatched++;}});
  // An injected adapter can report its own count when it does not use the
  // transport hook. An uninstrumented adapter cannot establish a count.
  const reported=result?.providerRequests;
  return {...searchOutcome(result),providerRequests:dispatched|| (Number.isSafeInteger(reported)&&reported>=0?reported:0)};
 }catch{
  return {status:'provider_failed',rows:[],complete:false,providerRequests:dispatched};
 }
}
async function readCandidates(query,key,reads,search,options){
 if(!query)return {status:'not_requested',rows:[],complete:false};
 if(!reads.has(key)&&options.signal?.aborted)return {status:'deadline_deferred',rows:[],complete:false};
 if(!reads.has(key))reads.set(key,Promise.resolve().then(()=>searchWithCount(query,search,options)));
 return reads.get(key);
}
export async function prepareStopPlaces({stations=[],saved=[],evidence=[],destination=null}={}, {search=searchPlaces,env=process.env,fetcher=fetch,reads=new Map(),registry=null,signal}={}){
 const savedIndex=stationIndex(saved),sourceIndex=stationIndex(evidence),out=[];
 let providerRequests=0;
 for(const station of stations){
  const {dayId,stopId,label}=station,key=stationKey(dayId,stopId,label);
  const prior=savedIndex.get(key)??[],savedId=uniqueSaved(prior);
  const source=original(sourceIndex.get(key)??[]),originalPlace=originalView(source);
  const base={dayId,stopId,label,originalPlace,savedPlaceId:savedId};
  if(savedId){out.push({...base,proposedPlace:null,alternatives:[],searchOutcome:'saved'});continue}
  const query=queryFor(label,station.locality??destination,source);
  const languageCode=preparedPlaceLanguage(registry,source?.sourceRef),readKey=JSON.stringify([query,languageCode]);
  const started=!!query&&!reads.has(readKey);
  const result=await readCandidates(query,readKey,reads,search,{env,fetcher,languageCode,signal});
  if(started)providerRequests+=result.providerRequests??0;
  out.push({...base,...proposal(result.rows,source,result.complete),searchOutcome:result.status});
 }
 return {stations:out,providerRequests};
}
