// #606. Offline, single-process proof for trusted JSON fixtures only.
// No HTTP route, live model, live authorization or persistent storage.
import {editTask,restoreProtectedRefs} from './unified-day-edit-task.mjs';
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
 if(change?.kind==='replace'&&Object.hasOwn(change,'reason')){
  requireEdit(exact(change,'kind visitId reason')&&typeof change.visitId==='string'&&change.visitId.trim()&&
   ['rain','closed','preference','rest'].includes(change.reason));
  return;
 }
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
 if(kind==='delay'){
  requireEdit(days.length===1);
  const {day,visit}=target(next,input);
  validateDelta(day,visit,input,days[0]);
  Object.assign(day,structuredClone(days[0]));
  effect={travelMinutesDelta:0,stay:null};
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
  case 'replace':return change.reason?'بديل مقترح غير متحقق من إتاحته. لم يتم الحجز.':'استبدال زيارة مرنة برغبة محفوظة.';
  case 'add_wish':return 'إضافة رغبة محفوظة دون تغيير مواعيد الزيارات الأخرى.';
  case 'remove':return 'حذف الزيارة المحددة مع الحفاظ على بقية المواعيد. لم تُلغَ أي حجوزات.';
  default:return 'تأخير الزيارة '+change.minutes+' دقيقة مع إبقاء نهايتها والانتقالات.';
 }
}
function memory(db){
 const list=db.prepare('PRAGMA database_list').all();
 requireEdit(list.length===1&&list[0].name==='main'&&list[0].file==='','DAY_EDIT_MEMORY_ONLY');
}
export function dayEditFixture(db,{ownerId,clock,authorize,protectedContext,resolveWish,syntheticModel}){
 memory(db);
 requireEdit(typeof ownerId==='string'&&ownerId.trim()!==''&&typeof clock==='function'&&typeof authorize==='function'&&typeof protectedContext==='function');
 db.exec(`CREATE TABLE IF NOT EXISTS fixture_day_edits(
 owner TEXT NOT NULL, request TEXT NOT NULL, snapshot TEXT NOT NULL,snapshot_fingerprint TEXT NOT NULL,decision_id TEXT,UNIQUE(owner,decision_id),
 PRIMARY KEY(owner,request))`);
 const get=db.prepare('SELECT request,snapshot,snapshot_fingerprint,decision_id FROM fixture_day_edits WHERE owner=? AND request=?');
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
 // Bind the exact stored preview/receipt bytes to their owner, request and decision.
 // This detects snapshot drift or mismatched rows, not an attacker who can rewrite the ledger.
 function snapshotFingerprint(request,decisionId,body){
  return createHash('sha256').update(JSON.stringify(['day-edit-snapshot-v1',ownerId,request,decisionId,body])).digest('hex');
 }
 function checkedSnapshot(row){
  requireEdit(typeof row?.snapshot==='string'&&row.snapshot_fingerprint===snapshotFingerprint(row.request,row.decision_id,row.snapshot),'DAY_EDIT_SNAPSHOT_INVALID');
  try{return JSON.parse(row.snapshot)}catch{requireEdit(false,'DAY_EDIT_SNAPSHOT_INVALID')}
 }
 function existing(input,context){
  const previous=get.get(ownerId,input.requestId);
  if(!previous)return null;
  const saved=checkedSnapshot(previous);
  requireEdit(equal(saved.input,input)&&!saved.receipt&&saved.digest===context.digest&&
   saved.base===context.row.body,'DAY_EDIT_STALE');
  return saved;
 }
 function stopped(input,status,reason){
  const {requestId,tripId,dayId,baseRevision}=input;
  return {requestId,tripId,dayId,baseRevision,status,reason,bookingExecuted:false};
 }
 function replay(saved,now){
  if(!saved.preview)return stopped(saved.input,'unknown_outcome','لم تصل نتيجة مؤكدة. لن يتكرر الطلب تلقائيًا.');
  requireEdit(now<saved.until,'DAY_EDIT_EXPIRED');
  return saved.preview;
 }
 function ready(input,modelDay,now,{row,record,digest,wish}){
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
   return {input,digest,base:row.body,preview:result,until};
 }
 function insert(input,snapshot){
  const body=JSON.stringify(snapshot);
  db.prepare('INSERT INTO fixture_day_edits(owner,request,snapshot,snapshot_fingerprint) VALUES(?,?,?,?)')
   .run(ownerId,input.requestId,body,snapshotFingerprint(input.requestId,null,body));
 }
 function updateSnapshot(input,snapshot,decisionId=null){
  const body=JSON.stringify(snapshot);
  requireEdit(db.prepare('UPDATE fixture_day_edits SET snapshot=?,snapshot_fingerprint=?,decision_id=? WHERE owner=? AND request=?')
   .run(body,snapshotFingerprint(input.requestId,decisionId,body),decisionId,ownerId,input.requestId).changes===1,'DAY_EDIT_STALE');
 }
 function preview(request,modelDay){
  const input=structuredClone(request);
  validate(input);
  return tx(now=>{
   const context=current(input);
   const saved=existing(input,context);
   if(saved)return replay(saved,now);
   requireEdit(!input.change.reason);
   const snapshot=ready(input,modelDay,now,context);
   insert(input,snapshot);
   return snapshot.preview;
  });
 }
 function reserve(input,now){
  const context=current(input);
  const saved=existing(input,context);
  if(saved)return {preview:replay(saved,now)};
  const {record,row,digest}=context;
  requireEdit(record.trip.revision===input.baseRevision,'DAY_EDIT_STALE');
  const trip=record.trip;
  const plan=trip.journey??trip.plan?.suggestedProgram;
  requireEdit(plan,'DAY_EDIT_UNAVAILABLE');
  if(input.change.kind==='change_lodging'&&!plan.referencePlan){
   const preview=stopped(input,'blocked','لا تتضمن هذه الخطة خيارات مبيت مرتبطة بالليالي. بقي البرنامج كما هو.');
   insert(input,{input,digest,base:row.body,preview,until:now+60000});
   return {preview};
  }
  requireEdit(typeof syntheticModel==='function','DAY_EDIT_UNAVAILABLE');
  if(input.change.kind==='delay'){
   const {visit}=target(record,input);
   requireEdit(input.change.minutes<visit.durationMinutes,'DAY_EDIT_TIME');
  }
  const task=editTask(trip,input,context.wish);
  insert(input,{input,digest,base:row.body});
  return {task};
 }
 function finish(input,modelDay,now){
  const context=current(input);
  const saved=existing(input,context);
  requireEdit(saved&&!saved.preview,'DAY_EDIT_STALE');
  if(modelDay===undefined)return replay(saved,now);
  const snapshot=modelDay===null?
   {...saved,until:now+60000,preview:stopped(input,'blocked','تعذّر اقتراح تعديل مناسب يحافظ على مواعيد اليوم.')}:
   ready(input,restoreProtectedRefs(context.record.trip,input,modelDay),now,context);
  updateSnapshot(input,snapshot);
  return snapshot.preview;
 }
 async function propose(request){
  const input=structuredClone(request);
  validate(input);
  const pending=tx(now=>reserve(input,now));
  if(pending.preview)return pending.preview;
  // Commit the attempt before dispatch. An interrupted call is never replayed automatically.
  let modelDay;
  try{modelDay=await syntheticModel(pending.task)}
  catch{return tx(now=>finish(input,undefined,now))}
  return tx(now=>finish(input,modelDay,now));
 }
 function decide(decision){
  requireEdit(exact(decision,'requestId tripId dayId baseRevision previewId decisionId decision')&&uuid(decision.requestId));
  const {decisionId,decision:action}=decision;
  requireEdit(uuid(decisionId)&&decisionId!==decision.requestId&&['approve','reject'].includes(action));
  return tx(now=>{
   const found=get.get(ownerId,decision.requestId);
   requireEdit(found,'DAY_EDIT_DENIED');
   const saved=checkedSnapshot(found);
   const {input,preview:proposal}=saved;
   requireEdit(proposal?.status==='ready','DAY_EDIT_NOT_READY');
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
   updateSnapshot(input,saved,decisionId);
   return saved.receipt;
  });
 }
 // Read only. Never synthesize an approval or rerun an interrupted task.
 function resume(){
  return tx(now=>{
   const rows=db.prepare('SELECT request,snapshot,snapshot_fingerprint,decision_id FROM fixture_day_edits WHERE owner=? AND decision_id IS NULL').all(ownerId);
   const pending=[];
   for(const row of rows){
    const saved=checkedSnapshot(row);
    const {input}=saved;
    validate(input);
    requireEdit(input.requestId===row.request,'DAY_EDIT_STALE');
    if(saved.preview&&now>=saved.until)continue;
    const context=current(input);
    if(saved.base!==context.row.body||saved.digest!==context.digest)continue;
    pending.push(replay(saved,now));
   }
   return pending;
  });
 }
 return Object.freeze({preview,propose,decide,resume});
}
