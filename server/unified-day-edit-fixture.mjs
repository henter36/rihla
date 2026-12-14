// #606. Offline, single-process proof for trusted JSON fixtures only.
// No route, model invocation, live authorization or persistent storage.
// Accept only a model's shorter, delayed visit inside its existing time slot.
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {readUnifiedSavedFixture} from './unified-saved-fixture-reader.mjs';

function requireEdit(ok,code='DAY_EDIT_INVALID'){
 if(!ok)throw Object.assign(new Error(code),{code});
}
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const exact=(value,keys)=>value&&equal(Object.keys(value).sort(),keys.split(' ').sort());
function validate(input){
 requireEdit(exact(input,'requestId tripId dayId baseRevision change'));
 const {requestId,tripId,dayId,baseRevision,change}=input;
 requireEdit(uuid(requestId)&&uuid(tripId)&&typeof dayId==='string'&&dayId.length>0);
 requireEdit(Number.isSafeInteger(baseRevision)&&baseRevision>0&&baseRevision<Number.MAX_SAFE_INTEGER);
 requireEdit(exact(change,'kind visitId minutes')&&change.kind==='delay');
 requireEdit(typeof change.visitId==='string'&&change.visitId.length>0);
 requireEdit(Number.isSafeInteger(change.minutes)&&change.minutes>0&&change.minutes<=1440);
}
function unique(items,id){
 const matches=items.filter(x=>x.id===id);
 requireEdit(matches.length===1);
 return matches[0];
}
function target(record,input){
 const {trip}=record;
 requireEdit(trip.kind==='flexible'&&trip.revision===input.baseRevision,'DAY_EDIT_STALE');
 const plan=trip.plan.suggestedProgram;
 requireEdit(plan&&trip.plan.suggestedDates?.source==='suggestion');
 const day=unique((plan.referencePlan??plan).days,input.dayId);
 const visit=unique(day.visits,input.change.visitId);
 requireEdit(visit.protectedActivityId===null&&visit.kind==='place'&&
  visit.duration.basis==='model_estimate'&&visit.duration.verification==='unchecked'&&
  visit.duration.sourceIds.length===0&&visit.duration.checkedAt===null,'DAY_EDIT_PROTECTED');
 return {day,visit};
}
function candidate(record,input,proposed){
 const next=structuredClone(record);
 const {day,visit}=target(next,input);
 requireEdit(proposed?.id===day.id&&Array.isArray(proposed.visits));
 const changed=unique(proposed.visits,visit.id);
 const end=visit.start+visit.durationMinutes;
 requireEdit(changed.start===visit.start+input.change.minutes&&
  Number.isSafeInteger(changed.durationMinutes)&&changed.durationMinutes>0&&
  changed.start+changed.durationMinutes===end,'DAY_EDIT_TIME');
 requireEdit(visit.start>=day.start&&end<=day.end&&
  (visit.openingStart===null||changed.start>=visit.openingStart)&&
  (visit.openingEnd===null||end<=visit.openingEnd),'DAY_EDIT_TIME');
 // Only compare against the allowed delta. Never repair or reorder the output.
 visit.start=changed.start;
 visit.durationMinutes=changed.durationMinutes;
 requireEdit(equal(day,proposed),'DAY_EDIT_SCOPE');
 next.trip.revision++;
 readUnifiedSavedFixture({id:next.trip.id,revision:next.trip.revision,body:JSON.stringify(next)});
 return next;
}
function memory(db){
 const list=db.prepare('PRAGMA database_list').all();
 requireEdit(list.length===1&&list[0].name==='main'&&list[0].file==='','DAY_EDIT_MEMORY_ONLY');
}
export function dayEditFixture(db,{ownerId,clock,authorize}){
 memory(db);
 requireEdit(typeof ownerId==='string'&&ownerId.trim()!==''&&typeof clock==='function'&&typeof authorize==='function');
 db.exec(`CREATE TABLE IF NOT EXISTS fixture_day_edits(
 owner TEXT NOT NULL, request TEXT NOT NULL, snapshot TEXT NOT NULL,
 PRIMARY KEY(owner,request))`);
 const get=db.prepare('SELECT snapshot FROM fixture_day_edits WHERE owner=? AND request=?');
 const read=db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? AND id=?');
 const write=db.prepare('UPDATE owned_trips SET body=?,revision=? WHERE owner_id=? AND id=? AND revision=? AND body=?');
 function tx(run){
  memory(db);
  db.exec('BEGIN IMMEDIATE');
  try{
   const now=clock();
   requireEdit(Number.isSafeInteger(now)&&now>=0&&now<8640000000000000-60000);
   const result=run(now);
   db.exec('COMMIT');
   return structuredClone(result);
  }catch(error){
   if(db.isTransaction)db.exec('ROLLBACK');
   throw error;
  }
 }
 function current(input){
  const row=read.get(ownerId,input.tripId);
  const record=readUnifiedSavedFixture(row);
  requireEdit(record&&authorize(structuredClone({ownerId,input,trip:record.trip}))===true,'DAY_EDIT_DENIED');
  return {row,record};
 }
 function preview(request,modelDay){
  const input=structuredClone(request);
  validate(input);
  return tx(now=>{
   const {row,record}=current(input);
   const previous=get.get(ownerId,input.requestId);
   if(previous){
    const saved=JSON.parse(previous.snapshot);
    requireEdit(equal(saved.input,input)&&!saved.receipt&&saved.base===row.body,'DAY_EDIT_STALE');
    requireEdit(now<saved.until,'DAY_EDIT_EXPIRED');
    return saved.preview;
   }
   const day=structuredClone(modelDay);
   candidate(record,input,day);
   const {change,...ids}=input;
   const until=now+60000;
   const result={...ids,previewId:randomUUID(),status:'ready',expiresAt:new Date(until).toISOString(),
    days:[day],sources:record.trip.sources,summary:'تأخير الزيارة '+change.minutes+' دقيقة مع إبقاء نهايتها والانتقالات.',
    impact:{travelMinutesDelta:0,costDeltaMinor:null,currency:null,unknownCosts:['visit'],basis:'estimate'},
    bookingExecuted:false};
   const snapshot={input,base:row.body,preview:result,until};
   db.prepare('INSERT INTO fixture_day_edits(owner,request,snapshot) VALUES(?,?,?)')
    .run(ownerId,input.requestId,JSON.stringify(snapshot));
   return result;
  });
 }
 function accept(decision){
  requireEdit(exact(decision,'requestId tripId dayId baseRevision previewId accept')&&decision.accept===true&&uuid(decision.requestId));
  return tx(now=>{
   const found=get.get(ownerId,decision.requestId);
   requireEdit(found,'DAY_EDIT_DENIED');
   const saved=JSON.parse(found.snapshot);
   const {input,preview:proposal}=saved;
   const {requestId,tripId,dayId,baseRevision}=input;
   const ids={requestId,tripId,dayId,baseRevision,previewId:proposal.previewId};
   requireEdit(equal(decision,{...ids,accept:true}),'DAY_EDIT_STALE');
   const {row,record}=current(input);
   if(saved.receipt)return saved.receipt;
   requireEdit(now<saved.until,'DAY_EDIT_EXPIRED');
   requireEdit(saved.base===row.body,'DAY_EDIT_STALE');
   const next=candidate(record,input,proposal.days[0]);
   const revision=next.trip.revision;
   requireEdit(write.run(JSON.stringify(next),revision,ownerId,tripId,baseRevision,row.body).changes===1,'DAY_EDIT_STALE');
   saved.receipt={...ids,status:'saved',revision,bookingExecuted:false};
   delete saved.base;
   requireEdit(db.prepare('UPDATE fixture_day_edits SET snapshot=? WHERE owner=? AND request=?')
    .run(JSON.stringify(saved),ownerId,requestId).changes===1);
   return saved.receipt;
  });
 }
 return Object.freeze({preview,accept});
}
