// Proposed v2 context for an isolated operator fixture. No live transport,
// authorization, geographic inference, itinerary assembly or HTTP registration.
import {tripMetadata} from './trip-metadata.mjs';
import {normalizeActivityPreferences} from './research-activity-preferences.mjs';
import {GENERATION_LIMITS} from './itinerary-planner.mjs';

const fail=()=>Object.assign(new Error('REFERENCE_WHOLE_INPUT_INVALID'),{code:'REFERENCE_WHOLE_INPUT_INVALID'});
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const only=(v,keys)=>object(v)&&Object.keys(v).every(k=>keys.includes(k));
const label=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v);
const optional=(v,max)=>v===undefined||label(v,max);
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const modes=['walk','bike','car','transit','taxi','rail','flight','ferry','other'];
const inputKeys=['requestId','origin','originCountry','destination','destinationCity','destinationCountry','startDate','endDate','travelers','planning','activityPreferences','fixedAppointments','consent'];
function mobilityInput(value){
 if(value===undefined)return null;
 if(!only(value,['kind','modes'])||!['prefer','require'].includes(value.kind)||
  !Array.isArray(value.modes)||!value.modes.length||!value.modes.every(v=>modes.includes(v))||
  new Set(value.modes).size!==value.modes.length){throw fail()}
 return {kind:value.kind,modes:[...value.modes]};
}
function planningInput(value={}){
 if(!only(value,['basePlace','zone','start','end','mobility'])||!optional(value.basePlace,300)||!optional(value.zone,100)){throw fail()}
 const start=value.start??540,end=value.end??1200;
 if((value.start!==undefined&&!int(value.start,0,1439))||(value.end!==undefined&&!int(value.end,1,1440))||end<=start){throw fail()}
 if(value.zone!==undefined){
  try{new Intl.DateTimeFormat('en',{timeZone:value.zone})}catch{throw fail()}
 }
 return {basePlace:value.basePlace?.trim()??null,zone:value.zone??null,mobility:mobilityInput(value.mobility),
  visitWindow:{start,end,startBasis:value.start===undefined?'default':'traveler',endBasis:value.end===undefined?'default':'traveler'}};
}
function appointmentsInput(value=[],first,last,zone){
 if(!Array.isArray(value)){throw fail()}
 const rows=value.map((a,i)=>{
  if(!only(a,['date','title','place','start','duration'])||!date(a.date)||first!==null&&a.date<first||last!==null&&a.date>last||
   !label(a.title,200)||!label(a.place,300)||!int(a.start,0,1439)||!int(a.duration,1,1440)||a.start+a.duration>1440){throw fail()}
  // An unspecified zone is deliberately unresolved; do not derive it
  // from the origin or an arbitrary destination in a multi-city trip.
  return {id:'user-fixed-'+(i+1),date:a.date,zone,title:a.title,place:a.place,start:a.start,durationMinutes:a.duration};
 });
 // Without a known appointment zone, apparent overlaps are not proof
 // of a conflict across cities. The model must resolve the context.
 if(zone!==null){
  for(const [i,a] of rows.entries()){
   if(rows.slice(0,i).some(b=>b.date===a.date&&a.start<b.start+b.durationMinutes&&b.start<a.start+a.durationMinutes)){throw fail()}
  }
 }
 return rows;
}
// General V4 may omit one or both civil dates (and traveler count).
// Legacy V3 and its historical request bodies use the original strict path.
function inputDates(raw,general){
 const startDate=raw.startDate??null,endDate=raw.endDate??null;
 if((raw.startDate!==undefined&&!date(raw.startDate))||(raw.endDate!==undefined&&!date(raw.endDate)))throw fail();
 const flexible=startDate===null||endDate===null,duration=raw.durationDays;
 if(flexible&&!general||duration!==undefined&&(!general||!int(duration,1,GENERATION_LIMITS.days)))throw fail();
 const tripDays=flexible?(duration??GENERATION_LIMITS.days):1+(Date.parse(endDate)-Date.parse(startDate))/86400000;
 if(tripDays<1||tripDays>GENERATION_LIMITS.days||!flexible&&duration!==undefined&&duration!==tripDays)throw fail();
 return {startDate,endDate,tripDays,flexible};
}
export function referenceWholeInput(raw,{rehearsal=false,general=false,hasDescription=false}={}){
 general=general&&rehearsal;
 const unknownOrigin=rehearsal&&raw?.origin===undefined;
 // Only the private general builder can establish a valid free description.
 // A destination not supplied by the traveler stays unknown in the context.
 const unknownDestination=general&&hasDescription&&raw?.destination===undefined;
 const consentValid=raw?.consent===true||(rehearsal&&raw?.consent===undefined);
 if(!only(raw,general?[...inputKeys,'durationDays']:inputKeys)||!consentValid||!uuid(raw.requestId)||(!unknownOrigin&&!label(raw.origin,200))||
  (unknownOrigin&&raw.originCountry!==undefined)||
  !optional(raw.originCountry,120)||(!unknownDestination&&!label(raw.destination,200))||(!general&&raw.travelers===undefined)){throw fail()}
 const {startDate,endDate,tripDays,flexible}=inputDates(raw,general);
 const metadata=tripMetadata(raw,{errorCode:'REFERENCE_WHOLE_INPUT_INVALID'}),planning=planningInput(raw.planning);
 const ownedAppointments=appointmentsInput(raw.fixedAppointments,startDate,endDate,planning.zone);
 return {requestId:raw.requestId,tripDays,ownedAppointments,
  modelInput:{origin:raw.origin?.trim()??null,originCountry:raw.originCountry?.trim()??null,
   destination:raw.destination?.trim()??null,destinationCity:metadata.destinationCity??null,
   destinationCountry:metadata.destinationCountry??null,startDate,endDate,
   ...(flexible?{durationDays:raw.durationDays??null}:{}),
   travelers:metadata.travelers??null,planning,activityPreferences:normalizeActivityPreferences(raw.activityPreferences)}};
}
