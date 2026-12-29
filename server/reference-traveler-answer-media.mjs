// Display-time decoration of the trusted native view only. Slot IDs are not
// public place IDs; the existing licensed index resolves independent venue
// observations and current image rights. Never modify or persist the view.
import {uuid} from './reference-general-rehearsal-record.mjs';

const label=value=>typeof value==='string'&&Boolean(value.trim());
const normalized=value=>label(value)?value.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase():null;

function countryFor(stops,city){
 const matches=stops.filter(stop=>normalized(stop.city)===normalized(city));
 const country=matches[0]?.country;
 return label(country)&&matches.every(stop=>normalized(stop.country)===normalized(country))?country:null;
}
function candidate(subject,name,city,country,evidence){
 if(!label(name)||!label(city))return null;
 const sourceUrls=[...new Set(evidence.filter(item=>item?.basis==='published'&&label(item.url)).map(item=>item.url))];
 return sourceUrls.length?{subject,request:{name,city,country:label(country)?country:null,sourceUrls}}:null;
}
function activityCandidate(day,entry,stops){
 if(!['activity','meal'].includes(entry.kind)||!entry.place)return null;
 const {name,country,evidence}=entry.place,city=entry.place.city??day.city;
 return candidate({dayId:day.id,visitId:entry.id},name,city,country??countryFor(stops,city),[...evidence,...entry.evidence]);
}
function stayCandidate(stay,option,stops){
 return candidate({groupId:stay.id,optionId:option.id},option.name,stay.city,countryFor(stops,stay.city),option.evidence);
}
function viewCandidates(view){
 const activities=view.days.flatMap(day=>[...day.schedule,...day.optionalIdeas].map(entry=>activityCandidate(day,entry,view.stops)));
 const stays=view.lodging.flatMap(stay=>stay.options.map(option=>stayCandidate(stay,option,view.stops)));
 return [...activities,...stays].filter(Boolean);
}
export function travelerAnswerMedia(view,libraryIndex){
 if(typeof libraryIndex?.displayVenueMedia!=='function')return [];
 try{
  const candidates=viewCandidates(view);
  const matches=libraryIndex.displayVenueMedia(candidates.map(row=>row.request));
  if(!Array.isArray(matches)||matches.length!==candidates.length)return [];
  return candidates.flatMap(({subject},i)=>matches[i]?[{...subject,...matches[i],identityVerified:true}]:[]);
 }catch{return []} // An unavailable image must not block the trip.
}
function exactKeys(value,keys){
 return value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
}
function exactSubject(subject,keys){
 return exactKeys(subject,keys)&&keys.every(key=>label(subject[key]));
}
function unique(rows,id){
 const matches=rows.filter(row=>row.id===id);
 return matches.length===1?matches[0]:null;
}
function currentSubjectCandidate(view,subject){
 if(exactSubject(subject,['dayId','visitId'])){
  const day=unique(view.days,subject.dayId);
  const entry=day&&unique([...day.schedule,...day.optionalIdeas],subject.visitId);
  return entry?activityCandidate(day,entry,view.stops):null;
 }
 if(exactSubject(subject,['groupId','optionId'])){
  const stay=unique(view.lodging,subject.groupId),option=stay&&unique(stay.options,subject.optionId);
  return option?stayCandidate(stay,option,view.stops):null;
 }
 return null;
}
// Trusted current owner-scoped projection only. The request identifies a
// subject, not an image, place, URL or historical snapshot. Bytes are an
// internal result and never attached to the traveler view or archive.
export function readTravelerAnswerBinaryMedia(view,subject,libraryIndex){
 if(typeof libraryIndex?.readVenueBinaryMedia!=='function')return null;
 try{
  const binding=currentSubjectCandidate(view,subject);
  if(!binding)return null;
  const payload=libraryIndex.readVenueBinaryMedia(binding.request);
  return payload?{...binding.subject,...payload,identityVerified:true}:null;
 }catch{return null}
}


// Descriptions advertise candidates, not validated bytes. The trusted host
// can issue separate opaque handles and retain each candidate's credit.
export function describeTravelerAnswerBinaryMedia(view,subject,libraryIndex){
 if(typeof libraryIndex?.describeVenueBinaryMedia!=='function')return [];
 try{
  const binding=currentSubjectCandidate(view,subject);
  if(!binding)return [];
  return libraryIndex.describeVenueBinaryMedia(binding.request).map(row=>({...binding.subject,...row,identityVerified:true}));
 }catch{return []}
}

// The caller supplies an authenticated, already owner-scoped operator
// access object, not an owner identifier, a browser-provided view or an
// image ID. Re-read the current saved revision on every media access.
// The original unsaved preview is a separate revision-1 surface.
function ownedMediaContext(ownerAccess,locator){
 const saved=exactKeys(locator,['requestId','tripId','revision','subject']);
 if(!saved&&!exactKeys(locator,['requestId','revision','subject']))return null;
 const {requestId,tripId,revision,subject}=locator;
 if(!uuid(requestId)||!Number.isSafeInteger(revision)||(saved?(!uuid(tripId)||revision<2):revision!==1))return null;
 const model=saved?ownerAccess.trips.get(tripId):ownerAccess.result(requestId).travelerAnswer;
 if(model?.status!=='projected'||model.requestId!==requestId||model.revision!==revision||saved&&model.id!==tripId)return null;
 return {view:model.view,subject,identity:{requestId,revision,...(saved?{tripId}:{})}};
}
export function readOwnedTravelerAnswerBinaryMedia(ownerAccess,locator,libraryIndex){
 try{
  const context=ownedMediaContext(ownerAccess,locator);
  if(!context)return null;
  const payload=readTravelerAnswerBinaryMedia(context.view,context.subject,libraryIndex);
  return payload?{...context.identity,...payload}:null;
 }catch{return null}
}
export function describeOwnedTravelerAnswerBinaryMedia(ownerAccess,locator,libraryIndex){
 try{
  const context=ownedMediaContext(ownerAccess,locator);
  return context?describeTravelerAnswerBinaryMedia(context.view,context.subject,libraryIndex).map(row=>({...context.identity,...row})):[];
 }catch{return []}
}
// imageId is an internal selection from a trusted opaque handle, not a field
// permitted in locator or accepted from a client. This never substitutes a
// different image (and therefore never substitutes a different credit).
export function readOwnedTravelerAnswerBinaryCandidate(ownerAccess,locator,libraryIndex,imageId){
 if(!uuid(imageId)||typeof libraryIndex?.readVenueBinaryCandidate!=='function')return null;
 try{
  const context=ownedMediaContext(ownerAccess,locator);
  const binding=context&&currentSubjectCandidate(context.view,context.subject);
  if(!binding)return null;
  const payload=libraryIndex.readVenueBinaryCandidate(binding.request,imageId);
  return payload?{...context.identity,...binding.subject,...payload,identityVerified:true}:null;
 }catch{return null}
}
