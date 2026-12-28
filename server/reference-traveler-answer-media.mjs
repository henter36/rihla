// Display-time decoration of the trusted native view only. Slot IDs are not
// public place IDs; the existing licensed index resolves independent venue
// observations and current image rights. Never modify or persist the view.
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
function viewCandidates(view){
 const activities=view.days.flatMap(day=>[...day.schedule,...day.optionalIdeas].map(entry=>activityCandidate(day,entry,view.stops)));
 const stays=view.lodging.flatMap(stay=>stay.options.map(option=>candidate({groupId:stay.id,optionId:option.id},
  option.name,stay.city,countryFor(view.stops,stay.city),option.evidence)));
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
