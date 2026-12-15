// #606. Offline, single-process proof for trusted JSON fixtures only.
// No route, model invocation, live authorization or persistent storage.
import {applyScopedFixture} from './unified-day-edit-scope.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {readUnifiedSavedFixture} from './unified-saved-fixture-reader.mjs';

function requireEdit(ok,code='DAY_EDIT_INVALID'){
 if(!ok)throw Object.assign(new Error(code),{code});
}
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
function exact(value,keys){
 const fields=keys.split(' ');
 return value!=null&&Object.keys(value).length===fields.length&&fields.every(key=>Object.hasOwn(value,key));
}
function validate(input){
 requireEdit(exact(input,'requestId tripId dayId baseRevision change'));
 const {requestId,tripId,dayId,baseRevision,change}=input;
 requireEdit(uuid(requestId)&&uuid(tripId)&&typeof dayId==='string'&&dayId.length>0);
 requireEdit(Number.isSafeInteger(baseRevision)&&baseRevision>0&&baseRevision<Number.MAX_SAFE_INTEGER);
 const keys=new Map([['add_wish','wishId'],['replace','wishId visitId'],['change_lodging','lodgingGroupId optionId'],
  ['remove','visitId'],['delay','visitId']]).get(change?.kind);
 requireEdit(keys&&exact(change,'kind '+keys+(change.kind==='delay'?' minutes':'')));
 requireEdit(keys.split(' ').every(k=>typeof change[k]==='string'&&change[k].trim().length>0));
 if(change.kind==='delay')requireEdit(Number.isSafeInteger(change.minutes)&&change.minutes>0&&change.minutes<=1440);
}
function unique(items,id){
 const matches=items.filter(x=>x.id===id);
 requireEdit(matches.length===1);
 return matches[0];
}
function target(record,input){
 const {trip}=record;
 requireEdit(trip.revision===input.baseRevision,'DAY_EDIT_STALE');
 const plan=trip.journey??trip.plan?.suggestedProgram;
 requireEdit(plan&&(trip.kind==='dated'||trip.plan.suggestedDates?.source==='suggestion'));
 const day=unique((plan.referencePlan??plan).days,input.dayId);
 const visit=unique(day.visits,input.change.visitId);
 requireEdit(visit.protectedActivityId===null&&visit.kind==='place'&&
  visit.duration.basis==='model_estimate'&&visit.duration.verification==='unchecked'&&
  visit.duration.sourceIds.length===0&&visit.duration.checkedAt===null,'DAY_EDIT_PROTECTED');
 return {day,visit};
}
function validateDelta(day,visit,input,proposed){
 requireEdit(proposed!=null&&proposed.id===day.id&&Array.isArray(proposed.visits));
 if(input.change.kind==='remove'){
  requireEdit(day.visits.length===1&&equal(day.startPlace,day.endPlace)&&
   typeof proposed.freeTimeNote==='string'&&proposed.freeTimeNote.trim().length>0,'DAY_EDIT_SCOPE');
  requireEdit(equal(proposed,{...day,visits:[],legs:[],freeTimeNote:proposed.freeTimeNote}),'DAY_EDIT_SCOPE');
  return;
 }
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
}
function candidate(record,input,days,wish){
 const next=structuredClone(record);
 requireEdit(next.trip.revision===input.baseRevision,'DAY_EDIT_STALE');
 const {kind}=input.change;
 let effect;
 if(kind==='delay'||kind==='remove'){
  requireEdit(days.length===1);
  const {day,visit}=target(next,input);
  const minutes=day.legs.reduce((sum,leg)=>sum+leg.durationMinutes,0);
  validateDelta(day,visit,input,days[0]);
  Object.assign(day,structuredClone(days[0]));
  effect={travelMinutesDelta:kind==='remove'?-minutes:0,stay:null};
 }else{
  const plan=next.trip.journey??next.trip.plan?.suggestedProgram;
  requireEdit(plan);
  effect=applyScopedFixture(plan,input,days,wish);
 }
 if(next.trip.plan&&kind!=='delay'){
  next.trip.plan.estimatedCost=null;
  const gap='تحتاج تكلفة المجموعة إلى تحديث بعد تعديل البرنامج.';
  if(!next.trip.plan.unknownCosts.includes(gap))next.trip.plan.unknownCosts.push(gap);
 }
 next.trip.revision++;
 readUnifiedSavedFixture({id:next.trip.id,revision:next.trip.revision,body:JSON.stringify(next)});
 return {next,effect};
}
function describe(change){
 switch(change.kind){
  case 'change_lodging':return 'تغيير المبيت المقترح والانتقالات المرتبطة فقط دون حجز.';
  case 'replace':return 'استبدال زيارة مرنة برغبة محفوظة.';
  case 'add_wish':return 'إضافة رغبة محفوظة دون تغيير مواعيد الزيارات الأخرى.';
  case 'remove':return 'يوم حر في المبيت نفسه. لم تُلغَ أي حجوزات.';
  default:return 'تأخير الزيارة '+change.minutes+' دقيقة مع إبقاء نهايتها والانتقالات.';
 }
}
function memory(db){
 const list=db.prepare('PRAGMA database_list').all();
 requireEdit(list.length===1&&list[0].name==='main'&&list[0].file==='','DAY_EDIT_MEMORY_ONLY');
}
export function dayEditFixture(db,{ownerId,clock,authorize,protectedContext,resolveWish}){
 memory(db);
 requireEdit(typeof ownerId==='string'&&ownerId.trim()!==''&&typeof clock==='function'&&typeof authorize==='function'&&typeof protectedContext==='function');
 db.exec(`CREATE TABLE IF NOT EXISTS fixture_day_edits(
 owner TEXT NOT NULL, request TEXT NOT NULL, snapshot TEXT NOT NULL,decision_id TEXT,UNIQUE(owner,decision_id),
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
  const facts=protectedContext(ownerId,record.trip.id);
  requireEdit(typeof facts==='string'&&facts.length>0,'DAY_EDIT_DENIED');
  const wishId=input.change.wishId;
  const wish=wishId?resolveWish?.(ownerId,wishId):null;
  requireEdit(!wishId||wish?.id===wishId,'DAY_EDIT_WISH');
  const digest=createHash('sha256').update(JSON.stringify([facts,wish])).digest('hex');
  return {row,record,digest,wish};
 }
 function preview(request,modelDay){
  const input=structuredClone(request);
  validate(input);
  return tx(now=>{
   const {row,record,digest,wish}=current(input);
   const previous=get.get(ownerId,input.requestId);
   if(previous){
    const saved=JSON.parse(previous.snapshot);
    requireEdit(equal(saved.input,input)&&!saved.receipt&&saved.digest===digest&&saved.base===row.body,'DAY_EDIT_STALE');
    requireEdit(now<saved.until,'DAY_EDIT_EXPIRED');
    return saved.preview;
   }
   const days=structuredClone(Array.isArray(modelDay)?modelDay:[modelDay]);
   const {effect}=candidate(record,input,days,wish);
   const {change,...ids}=input;
   const until=now+60000;
   const unknownCosts=effect.stay?['lodging','travel']:['visit','travel'];
   const result={...ids,previewId:randomUUID(),status:'ready',expiresAt:new Date(until).toISOString(),
    days,sources:record.trip.sources,summary:describe(change),
    ...(effect.stay?{lodging:effect.stay}:{}),
    impact:{travelMinutesDelta:effect.travelMinutesDelta,costDeltaMinor:null,currency:null,unknownCosts,basis:'estimate'},
    bookingExecuted:false};
   const snapshot={input,digest,base:row.body,preview:result,until};
   db.prepare('INSERT INTO fixture_day_edits(owner,request,snapshot) VALUES(?,?,?)')
    .run(ownerId,input.requestId,JSON.stringify(snapshot));
   return result;
  });
 }
 function decide(decision){
  requireEdit(exact(decision,'requestId tripId dayId baseRevision previewId decisionId decision')&&uuid(decision.requestId));
  const {decisionId,decision:action}=decision;
  requireEdit(uuid(decisionId)&&decisionId!==decision.requestId&&['approve','reject'].includes(action));
  return tx(now=>{
   const found=get.get(ownerId,decision.requestId);
   requireEdit(found,'DAY_EDIT_DENIED');
   const saved=JSON.parse(found.snapshot);
   const {input,preview:proposal}=saved;
   const {requestId,tripId,dayId,baseRevision}=input;
   const ids={requestId,tripId,dayId,baseRevision,previewId:proposal.previewId,decisionId,decision:action};
   requireEdit(equal(decision,ids),'DAY_EDIT_STALE');
   const {row,record,digest,wish}=current(input);
   requireEdit(saved.digest===digest,'DAY_EDIT_STALE');
   if(saved.receipt){
    requireEdit(saved.receipt.decisionId===decisionId&&saved.receipt.decision===action,'DAY_EDIT_STALE');
    return saved.receipt;
   }
   requireEdit(!db.prepare('SELECT 1 FROM fixture_day_edits WHERE owner=? AND decision_id=?').get(ownerId,decisionId),'DAY_EDIT_STALE');
   requireEdit(now<saved.until,'DAY_EDIT_EXPIRED');
   requireEdit(saved.base===row.body,'DAY_EDIT_STALE');
   let revision=baseRevision;
   if(action==='approve'){
    const {next}=candidate(record,input,proposal.days,wish);
    revision=next.trip.revision;
    requireEdit(write.run(JSON.stringify(next),revision,ownerId,tripId,baseRevision,row.body).changes===1,'DAY_EDIT_STALE');
   }
   saved.receipt={...ids,status:action==='approve'?'saved':'rejected',revision,bookingExecuted:false};
   delete saved.base;
   requireEdit(db.prepare('UPDATE fixture_day_edits SET snapshot=?,decision_id=? WHERE owner=? AND request=?')
    .run(JSON.stringify(saved),decisionId,ownerId,requestId).changes===1);
   return saved.receipt;
  });
 }
 return Object.freeze({preview,decide});
}
