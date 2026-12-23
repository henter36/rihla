// #603: one local change to a saved, conditional whole-journey record.
// No model/provider, booking, route registration or independent evidence.
import {localInstant} from './research-transport.mjs';
import {prepareWholeReferenceDraft,readWholeReferenceTripRecord} from './reference-whole-journey-snapshot.mjs';
import {wholeHotelChainIds,wholeExcursionValidation} from './reference-whole-journey-diagnostics.mjs';
import {partitionReferenceHotelChain} from './reference-whole-leg-chains.mjs';

const MINUTE=60000,DAY=86400000;
const fail=code=>Object.assign(new Error(code),{code});
const invalid=()=>fail('REFERENCE_EDIT_INVALID');
const windowConflict=()=>fail('REFERENCE_EDIT_WINDOW_CONFLICT');
const stale=()=>fail('REFERENCE_EDIT_STALE');
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);

export function wholeVisitEditCommand(value){
 const keys=['tripId','baseRevision','activityId','proposedStart'];
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||
  !keys.every(key=>Object.hasOwn(value,key))||!uuid(value.tripId)||!Number.isSafeInteger(value.baseRevision)||
  value.baseRevision<2||!Number.isSafeInteger(value.baseRevision+1)||
  typeof value.activityId!=='string'||!value.activityId.trim()||
  !Number.isSafeInteger(value.proposedStart)||value.proposedStart<0||value.proposedStart>=1440)throw invalid();
 return Object.fromEntries(keys.map(key=>[key,value[key]]));
}
function boundary(day,minute){
 if(!Number.isSafeInteger(minute)||minute<0||minute>1440)throw windowConflict();
 const date=minute===1440?new Date(Date.parse(day.date)+DAY).toISOString().slice(0,10):day.date;
 try{return Date.parse(localInstant(date,minute%1440,day.zone))}
 catch{throw fail('REFERENCE_EDIT_LOCAL_TIME_REVIEW')}
}
function targetVisit(days,id){
 const found=days.flatMap(day=>day.visits.filter(visit=>visit.id===id).map(visit=>({day,visit})));
 if(found.length!==1)throw invalid();
 const {day,visit}=found[0];
 if(visit.kind!=='place'||visit.protectedActivityId!==null)throw fail('REFERENCE_EDIT_PROTECTED');
 return {day,visit};
}
function adjacentLeg(day,fromId,toId){
 const rows=day.legs.filter(leg=>leg.fromId===fromId&&leg.toId===toId);
 if(rows.length!==1)throw fail('REFERENCE_EDIT_TRANSPORT_REVIEW');
 return rows[0];
}
function plannedEdge(leg,lower,upper,direction){
 const depart=Date.parse(leg.departAt),arrive=Date.parse(leg.arriveAt),elapsed=leg.durationMinutes*MINUTE;
 if(!Number.isSafeInteger(elapsed)||elapsed<0||!Number.isFinite(depart)||!Number.isFinite(arrive)||arrive-depart!==elapsed){
  throw fail('REFERENCE_EDIT_TRANSPORT_REVIEW');
 }
 if(upper-lower<elapsed)throw windowConflict();
 if(depart>=lower&&arrive<=upper)return leg;
 // Reuse a conditional duration only for flexible modes. Changing a
 // timetable-dependent departure would require separate research.
 if(!['walk','car','taxi'].includes(leg.mode)||leg.duration.basis==='unknown')throw fail('REFERENCE_EDIT_TRANSPORT_REVIEW');
 const nextDepart=direction==='incoming'?upper-elapsed:lower;
 const stamp=at=>new Date(at).toISOString().replace('.000Z','Z');
 return {...leg,departAt:stamp(nextDepart),arriveAt:stamp(nextDepart+elapsed)};
}
function legImpact(before,after){
 return {id:before.id,mode:before.mode,durationMinutes:before.durationMinutes,
  before:{departAt:before.departAt,arriveAt:before.arriveAt},
  after:{departAt:after.departAt,arriveAt:after.arriveAt},
  changed:before.departAt!==after.departAt||before.arriveAt!==after.arriveAt};
}
// The owner-bound snapshot has already passed whole-journey validation.
// A selected hotel may split the first transfer. Its two legs and the
// intervening stop stay intact; the preview still describes two neighbours.
function visitApproach(journey,day,visit,prev,lower){
 const from=prev?.id??day.id+':start';
 if(prev||day.legs.some(l=>l.fromId===from&&l.toId===visit.id)){
  return {leg:adjacentLeg(day,from,visit.id),lower};
 }
 const binding=journey.dayBindings.find(b=>b.dayId===day.id);
 const group=journey.lodging.find(g=>g.id===binding?.lodgingGroupId);
 const hotel=group?.chosenOptionId;
 if(!hotel)throw fail('REFERENCE_EDIT_TRANSPORT_REVIEW');
 const arrival=adjacentLeg(day,from,hotel),leg=adjacentLeg(day,hotel,visit.id);
 const depart=Date.parse(leg.departAt);
 if(!Number.isFinite(depart)||depart<Date.parse(arrival.arriveAt))throw fail('REFERENCE_EDIT_TRANSPORT_REVIEW');
 return {leg,lower:Math.max(lower,depart)};
}
// An approved chain may contain a hotel before or after this visit. Keep
// every other leg and the planned stay intact. Never move out of a hotel
// earlier, or arrive there later, to accommodate a relocated visit.
function hotelEditBounds(journey,day,index,lower,upper){
 const eligible=wholeHotelChainIds(journey,journey.referencePlan.days).get(day.id);
 const excursion=wholeExcursionValidation(journey,journey.referencePlan.days);
 const isExcursion=excursion?.day.id===day.id;
 if(isExcursion)for(const id of excursion.anchors)eligible.add(id);
 const gaps=partitionReferenceHotelChain(isExcursion?excursion.day:day,eligible);
 if(!gaps)return null;
 const incoming=gaps[index].legs,outgoing=gaps[index+1].legs;
 const inLeg=incoming.at(-1),outLeg=outgoing[0];
 if(!day.legs.some(l=>l.id===inLeg.id)||!day.legs.some(l=>l.id===outLeg.id))throw fail('REFERENCE_EDIT_TRANSPORT_REVIEW');
 let earliest=lower,latest=upper;
 if(incoming.length>1){
  const arrival=Date.parse(incoming.at(-2).arriveAt),depart=Date.parse(inLeg.departAt);
  if(!Number.isFinite(arrival)||!Number.isFinite(depart)||depart<arrival)throw fail('REFERENCE_EDIT_TRANSPORT_REVIEW');
  earliest=Math.max(earliest,depart);
 }
 if(outgoing.length>1){
  const arrive=Date.parse(outLeg.arriveAt),departure=Date.parse(outgoing[1].departAt);
  if(!Number.isFinite(arrive)||!Number.isFinite(departure)||arrive>departure)throw fail('REFERENCE_EDIT_TRANSPORT_REVIEW');
  latest=Math.min(latest,arrive);
 }
 return {incoming:inLeg,outgoing:outLeg,earliest,latest};
}
function editDay(journey,day,visit,start){
 if(start===visit.start)throw invalid();
 const end=start+visit.durationMinutes;
 const index=day.visits.indexOf(visit),prev=day.visits[index-1],next=day.visits[index+1];
 const lower=boundary(day,prev?prev.start+prev.durationMinutes:day.start);
 const upper=boundary(day,next?next.start:day.end);
 const from=boundary(day,start),to=boundary(day,end);
 if(from<lower||to>upper||to<=from)throw windowConflict();
 let edges=hotelEditBounds(journey,day,index,lower,upper);
 if(!edges){
  const approach=visitApproach(journey,day,visit,prev,lower);
  edges={incoming:approach.leg,earliest:approach.lower,outgoing:adjacentLeg(day,visit.id,next?.id??day.id+':end'),latest:upper};
 }
 const {incoming,outgoing,earliest,latest}=edges;
 const newIn=plannedEdge(incoming,earliest,from,'incoming'),newOut=plannedEdge(outgoing,to,latest,'outgoing');
 const changedLegs=new Map([[incoming.id,newIn],[outgoing.id,newOut]]);
 const updated={...day,visits:day.visits.map(row=>row.id===visit.id?{...row,start}:row),
  legs:day.legs.map(row=>changedLegs.get(row.id)??row)};
 return {updated,impact:{dayId:day.id,previousStart:visit.start,proposedStart:start,proposedEnd:end,
  nextActivityId:next?.id??null,nextProtected:next?.kind==='protected',
  gapMinutes:(latest-Date.parse(newOut.arriveAt))/MINUTE,
  legs:[legImpact(incoming,newIn),legImpact(outgoing,newOut)],
  timingBasis:'unchecked_existing_estimate',openingHoursVerified:false}};
}
export function deriveWholeVisitEdit(raw,command,context){
 const input=wholeVisitEditCommand(command),record=readWholeReferenceTripRecord(raw),trip=record.trip;
 if(trip.id!==input.tripId||trip.revision!==input.baseRevision)throw stale();
 // Verify original owner-bound dates/appointments, not just plan structure.
 prepareWholeReferenceDraft({tripId:trip.id,revision:trip.revision,journey:trip.journey,context});
 const {day,visit}=targetVisit(trip.journey.referencePlan.days,input.activityId);
 const {updated,impact}=editDay(trip.journey,day,visit,input.proposedStart);
 const journey={...trip.journey,referencePlan:{...trip.journey.referencePlan,
  days:trip.journey.referencePlan.days.map(row=>row.id===day.id?updated:row)}};
 // All transport, protected appointment and whole-journey constraints are
 // checked again; never apply a local edit that overlaps intercity travel.
 const revision=trip.revision+1;
 try{prepareWholeReferenceDraft({tripId:trip.id,revision,journey,context})}
 catch(error){
  if(['REFERENCE_WHOLE_SNAPSHOT_INVALID','REFERENCE_PROTECTED_CONTEXT_REQUIRED'].includes(error.code))throw windowConflict();
  throw error;
 }
 const candidate=readWholeReferenceTripRecord({...record,trip:{id:trip.id,revision,journey}});
 return {candidate,impact};
}
