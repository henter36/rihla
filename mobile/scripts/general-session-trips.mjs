// Private Chrome rehearsal only. The source is the exact offline response read
// back from the owner ledger. No API accepts a plan, raw claims or owner ID.
import {isDeepStrictEqual} from 'node:util';
import {randomUUID,createHash} from 'node:crypto';
import {projectUnverifiedReferenceDraft} from '../../server/reference-draft-projection.mjs';
import {wholeVisitEditCommand} from '../../server/reference-whole-visit-edit.mjs';
import {previewVisit} from '../ui/visit-window.cjs';
import {clock} from '../ui/format.cjs';
import {localStamp} from './general-synthetic-program.mjs';

function check(valid){
 if(!valid)throw Object.assign(new Error('Rehearsal conflict'),{status:422});
}
function checked(j,appointments){
 const days=j.referencePlan.days;
 check(days.length&&j.estimatedTotalCost===null&&j.bookingExecuted===false);
 const protectedRows=[];
 for(const day of days){
  let cursor=day.start;
  check(day.legs.length===day.visits.length+1&&day.start<day.end);
  for(const [index,leg] of day.legs.entries()){
   const visit=day.visits[index];
   check(leg.departAt===localStamp(day,cursor)&&leg.arriveAt===localStamp(day,cursor+leg.durationMinutes));
   cursor+=leg.durationMinutes;
   check(cursor<=(visit?.start??day.end));
   if(!visit)continue;
   if(visit.kind==='protected')protectedRows.push({id:visit.protectedActivityId,date:day.date,
    title:visit.title,place:visit.place.name,start:visit.start,durationMinutes:visit.durationMinutes});
   cursor=visit.start+visit.durationMinutes;
  }
 }
 check(appointments.length===protectedRows.length);
 for(const {zone,...a} of appointments)check(protectedRows.some(row=>isDeepStrictEqual(row,a))&&
   (!zone||days.some(day=>day.date===a.date&&day.zone===zone)));
 return j;
}
function canSave({review}){return review.status==='conditional'&&review.canSave===true&&review.issues.length===0}
function project({claims,context}){
 const {input,ownedAppointments}=context;
 const {plan}=projectUnverifiedReferenceDraft(claims);
 return checked({...claims.journey,version:'synthetic-rehearsal',referencePlan:plan,
  startDate:input.startDate,endDate:input.endDate,travelers:input.travelers,
  windows:input.travelerScenario??{},bookingExecuted:false},ownedAppointments);
}
function changeTime(day,v,start){
 const test=previewVisit(day,v.id,clock(start));
 check(!test.error&&!test.outsideHours&&start<=1439);
 const previousStart=v.start;
 v.start=start;
 const legs=day.legs.filter(l=>l.fromId===v.id||l.toId===v.id).map(leg=>{
  const before={departAt:leg.departAt,arriveAt:leg.arriveAt};
  if(leg.fromId===v.id){
   leg.departAt=localStamp(day,start+v.durationMinutes);
   leg.arriveAt=localStamp(day,start+v.durationMinutes+leg.durationMinutes);
  }
  const after={departAt:leg.departAt,arriveAt:leg.arriveAt};
  return {id:leg.id,mode:leg.mode,durationMinutes:leg.durationMinutes,before,after,changed:!isDeepStrictEqual(before,after)};
 });
 const next=day.visits[day.visits.indexOf(v)+1];
 return {dayId:day.id,previousStart,proposedStart:start,proposedEnd:start+v.durationMinutes,legs,
  gapMinutes:test.gap,nextActivityId:next?.id??null,nextProtected:next?.kind==='protected',
  timingBasis:'unchecked_existing_estimate',openingHoursVerified:false};
}
export function sessionTrips(db,owner,host){
 const id=randomUUID(),requestId=host.id;
 db.exec('CREATE TEMP TABLE rehearsal_trips(owner TEXT, id TEXT, revision INTEGER, body TEXT, PRIMARY KEY(owner,id))');
 const read=db.prepare('SELECT revision,body FROM rehearsal_trips WHERE owner=? AND id=?');
 const save=db.prepare('INSERT INTO rehearsal_trips VALUES(?,?,2,?)');
 const update=db.prepare('UPDATE rehearsal_trips SET revision=revision+1,body=? WHERE owner=? AND id=? AND revision=?');
 let reviewed;
 async function draft(){
  const recorded=await host.result();
  const journey=project(recorded);
  check(!get(id));
  reviewed=journey;
  return {status:'itinerary_draft',requestId,trip:{id,revision:1},review:recorded.review,canApprove:canSave(recorded),journey,bookingExecuted:false};
 }
 function get(key){
  const row=read.get(owner,key);
  return row?{kind:'private_reference_trip',id:key,revision:row.revision,journey:JSON.parse(row.body)}:null;
 }
 async function approve(body){
  check(isDeepStrictEqual(body,{saveMode:'planning',baseRevision:1,acceptTentativeActivities:true}));
  const recorded=await host.result();
  check(canSave(recorded)&&reviewed&&isDeepStrictEqual(project(recorded),reviewed));
  if(!get(id))save.run(owner,id,JSON.stringify(reviewed));
  check(get(id).revision===2);
  return {status:'itinerary_saved',trip:{id,revision:2},bookingExecuted:false};
 }
 async function edit(command,approveEdit,fingerprint){
  const input=wholeVisitEditCommand(command);
  const {context}=await host.result();
  const model=get(input.tripId);
  check(model&&model.revision===input.baseRevision);
  const journey=checked(model.journey,context.ownedAppointments);
  const day=journey.referencePlan.days.find(d=>d.visits.some(v=>v.id===input.activityId));
  check(day);
  const impact=changeTime(day,day.visits.find(v=>v.id===input.activityId),input.proposedStart);
  const body=JSON.stringify(checked(journey,context.ownedAppointments));
  const previewFingerprint=createHash('sha256').update(JSON.stringify([owner,requestId,input,body])).digest('hex');
  if(!approveEdit)return {status:'visit_edit_preview',...input,impact,previewFingerprint,bookingExecuted:false};
  check(fingerprint===previewFingerprint&&update.run(body,owner,id,model.revision).changes===1);
  return {status:'visit_edit_saved',trip:{id,revision:model.revision+1},activityId:input.activityId,
   proposedStart:input.proposedStart,bookingExecuted:false};
 }
 return {get,approve,draft,edit,list:()=>[get(id)].filter(item=>item!==null)};
}
