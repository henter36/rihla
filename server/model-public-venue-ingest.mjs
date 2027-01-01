// Public facts from trusted server source observations, selected by a model
// result. No raw response, traveler context, quotations or trip dates enter
// the shared index. Model citations alone do not establish a public fact.
import {readVersionedPlanTaskValue} from './reference-plan-task-result.mjs';
import {referencePlanTaskDefinition} from './reference-plan-task-definition.mjs';
import {partialReferenceTaskDefinition} from './reference-partial-task-definition.mjs';
import {referenceWholeTaskDefinition} from './reference-whole-task-definition.mjs';
import {readTravelerAnswer} from './reference-traveler-answer-read.mjs';
import {readPublicVenueObservations} from './public-source-observation-reader.mjs';

const definitions=new Map([[1,referencePlanTaskDefinition],[2,partialReferenceTaskDefinition],[3,referenceWholeTaskDefinition]]);
const label=x=>typeof x==='string'&&x.trim().length>0;
const norm=x=>x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const same=(a,b)=>label(a)&&label(b)&&norm(a)===norm(b);

function locationKey(value){
 return label(value)?norm(value).replace(/[^\p{L}\p{M}\p{N}]+/gu,' ').trim():'';
}
function protectedLocationMatcher(snapshot){
 const places=(snapshot?.context?.ownedAppointments??[]).map(a=>locationKey(a?.place)).filter(Boolean);
 return value=>{
  const key=locationKey(value);
  if(!key)return false;
  const phrase=` ${key} `;
  // Compare entire word sequences, not substrings (e.g. Place vs Placebo).
  // A shared address is conservative: do not learn it from this private trip.
  return places.some(place=>` ${place} `.includes(phrase)||phrase.includes(` ${place} `));
 };
}

function placeCandidate(place,city,country){
 if(!label(place?.name)||!label(city)||place.identity?.basis!=='source_reported')return null;
 const urls=new Set(place.identity.citations.map(c=>c.url));
 if(!urls.size)return null;
 return {name:place.name,address:place.address,city,country,urls};
}
function dayCandidates(day,country){
 // A private/protected appointment or a dated event is not a venue claim.
 const visits=day.visits.filter(v=>v.kind==='place').map(v=>v.place);
 return [...visits,...day.preliminaryOptions.map(o=>o.place)].map(p=>placeCandidate(p,day.city,country));
}
function wholeCandidates(value){
 const stops=new Map((value.journey?.stops??[]).map(stop=>[stop.id,stop]));
 const bindings=new Map((value.journey?.dayBindings??[]).map(b=>[b.dayId,b.stopId]));
 const days=value.days.flatMap(day=>dayCandidates(day,stops.get(bindings.get(day.id))?.country??null));
 const lodging=(value.journey?.lodging??[]).flatMap(group=>{
  const stop=stops.get(group.stopId);
  return group.options.map(option=>placeCandidate(option,stop?.city,stop?.country??null));
 });
 return [...days,...lodging].filter(Boolean);
}
function nativeCandidate(place,city,country,evidence){
 if(!label(place?.name)||!label(city))return null;
 const urls=new Set([...place.evidence,...evidence].filter(item=>item.basis==='published'&&label(item.url)).map(item=>item.url));
 if(!urls.size)return null;
 return {name:place.name,address:place.address,city,country,urls};
}
function nativeCountry(stops,city){
 const countries=stops.filter(stop=>same(stop.city,city)&&label(stop.country)).map(stop=>stop.country);
 return countries.length&&countries.every(country=>same(country,countries[0]))?countries[0]:null;
}
function nativeEntryCandidate(entry,day,stops){
 if(!entry.place||!['activity','meal'].includes(entry.kind))return null;
 const city=entry.place.city??day.city,country=entry.place.country??nativeCountry(stops,city);
 return nativeCandidate(entry.place,city,country,entry.evidence);
}
function nativeCandidates(answer){
 const days=answer.days.flatMap(day=>[...day.schedule,...day.optionalIdeas].map(entry=>nativeEntryCandidate(entry,day,answer.stops)));
 const hotels=answer.lodging.flatMap(stay=>stay.options.map(option=>nativeCandidate(option,stay.city,nativeCountry(answer.stops,stay.city),[])));
 return [...days,...hotels].filter(Boolean);
}
// Candidate URLs for an independent post-answer source read. The original
// private place filter applies before any network access, not only storage.
export function nativePublicPlaceSourceUrls(snapshot,raw){
 const privateLocation=protectedLocationMatcher(snapshot);
 const candidates=nativeCandidates(readTravelerAnswer(snapshot,raw));
 const protectedCandidate=candidate=>privateLocation(candidate.name)||privateLocation(candidate.address);
 const privateUrls=new Set(candidates.filter(candidate=>protectedCandidate(candidate)).flatMap(candidate=>[...candidate.urls]));
 return [...new Set(candidates.filter(candidate=>!protectedCandidate(candidate)).flatMap(candidate=>[...candidate.urls]))]
  .filter(url=>!privateUrls.has(url));
}
function publicEvidence(row){
 return row?.kind==='public_venue'&&[row.policyId,row.sourceKey,row.sourceUrl,row.name,row.city,row.country,row.checkedAt].every(value=>label(value))&&
  Array.isArray(row.aliases)&&row.aliases.every(value=>label(value))&&(row.address===null||label(row.address));
}
function supports(candidate,row){
 return candidate.urls.has(row.sourceUrl)&&[row.name,...row.aliases].some(n=>same(n,candidate.name))&&same(row.city,candidate.city)&&
  (candidate.country===null||same(row.country,candidate.country))&&
  (candidate.address===null||same(row.address,candidate.address));
}
function sourceIdentity(row){return JSON.stringify([row.policyId,row.sourceKey])}
function sourcePage(row){return JSON.stringify([row.policyId,row.sourceUrl])}
function indexedVenue(row){
 const {policyId,sourceKey,name,aliases,city,country,sourceUrl,checkedAt}=row;
 return {policyId,sourceKey,destination:city,name,aliases,city,country,sourceUrl,checkedAt};
}
function unambiguousMatches(candidate,evidence){
 const matches=evidence.filter(row=>supports(candidate,row));
 const byPage=new Map();
 for(const row of matches){
  const key=sourcePage(row);
  if(!byPage.has(key))byPage.set(key,new Set());
  byPage.get(key).add(sourceIdentity(row));
 }
 // A listing URL can cover several branches. Without a unique matching
 // source entity on that page there is no safe automatic identity selection.
 return matches.filter(row=>byPage.get(sourcePage(row)).size===1);
}
function eligibleVenues(candidates,observations){
 const evidence=observations.filter(row=>publicEvidence(row)),byIdentity=new Map();
 for(const candidate of candidates){
  for(const row of unambiguousMatches(candidate,evidence)){
   const key=sourceIdentity(row),venue=indexedVenue(row),prior=byIdentity.get(key);
   if(!byIdentity.has(key))byIdentity.set(key,venue);
   else if(JSON.stringify(prior)!==JSON.stringify(venue))byIdentity.set(key,null);
  }
 }
 return [...byIdentity.values()].filter(Boolean);
}

// The caller supplies observations already obtained by a trusted public
// source adapter (not model-produced citations or traveler/HTTP input).
// A storage failure must not fail or regenerate the itinerary.
const empty={status:'not_ingested',candidates:0,eligible:0,inserted:0,refreshed:0,unchanged:0,reviewRequired:0,rejected:0};
function writeVenues(libraryIndex,candidates,venues){
 const counts={...empty,status:'index_ingested',candidates:candidates.length,eligible:venues.length};
 try{
  // Existing index batch size is not a limit on the number of model results.
  for(let offset=0;offset<venues.length;offset+=200){
   const saved=libraryIndex.ingestTrustedPublicVenueObservations(venues.slice(offset,offset+200));
   for(const key of ['inserted','refreshed','unchanged','reviewRequired','rejected'])counts[key]+=saved[key];
  }
 }catch{counts.status='partial_or_unavailable'}
 return counts;
}
export function ingestReferencePublicPlaces({response,publicPlaceObservations,libraryIndex}={}){
 if(!libraryIndex||!Array.isArray(publicPlaceObservations))return {...empty};
 let candidates,venues;
 try{
  const definition=definitions.get(response?.identity?.version)?.();
  if(!definition)return {...empty};
  const result=readVersionedPlanTaskValue(response,definition);
  if(result.result!=='plan'||result.question!==null||!result.days.length)return {...empty};
  if(definition.version===3&&result.journey===null)return {...empty};
  candidates=wholeCandidates(result);
  venues=eligibleVenues(candidates,publicPlaceObservations);
 }catch{return {...empty}}
 return writeVenues(libraryIndex,candidates,venues);
}

// Trusted internal caller only; accepts archived native raw output and source
// observations/pages already obtained by the server. Never reads new URLs or
// ties shared knowledge to a traveler, itinerary, room, price or appointment.
export function ingestTravelerAnswerPublicPlaces({snapshot,raw,publicPlaceObservations,publicSourcePages,libraryIndex}={}){
 if(!libraryIndex)return {...empty};
 let candidates,venues;
 try{
  // The native contract represents an owned appointment as an ordinary
  // activity. Its venue must not seed the shared index, even if a public
  // source verifies it or the model uses a different activity title.
  const privateLocation=protectedLocationMatcher(snapshot);
  candidates=nativeCandidates(readTravelerAnswer(snapshot,raw)).filter(candidate=>!privateLocation(candidate.name)&&!privateLocation(candidate.address));
  const prepared=Array.isArray(publicPlaceObservations)?publicPlaceObservations:[];
  const observations=[...prepared,...readPublicVenueObservations(publicSourcePages)]
   .filter(row=>publicEvidence(row)&&![row.name,row.address,...row.aliases].some(value=>privateLocation(value)));
  venues=eligibleVenues(candidates,observations);
 }catch{return {...empty}}
 return writeVenues(libraryIndex,candidates,venues);
}

