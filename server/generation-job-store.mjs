// Internal metadata for the existing owner-scoped generation ledger.
// No private input, source payload, route result, or draft body is stored here.
import {createHash} from 'node:crypto';
const fail=code=>Object.assign(Error(code),{code});
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const time=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000;
function requireId(id){if(!uuid(id)){throw fail('GENERATION_ID_INVALID')}}
export function initializeGenerationJobMetadata(db){
 const existing=new Set(db.prepare('PRAGMA table_info(owned_attempts)').all().map(c=>c.name));
 for(const [name,type] of [['input_fingerprint','TEXT'],['result_trip_id','TEXT'],['result_revision','INTEGER'],['result_expires_at','INTEGER']]){
  if(!existing.has(name)){db.exec('ALTER TABLE owned_attempts ADD COLUMN '+name+' '+type)}
 }
}
export function generationInputFingerprint(normalized){
 if(typeof normalized!=='string'||!normalized){throw fail('GENERATION_INPUT_INVALID')}
 return createHash('sha256').update(normalized).digest('hex');
}
function view(row,now){
 if(!row)return null;
 const resultAvailable=row.status==='draft_ready'&&row.result_expires_at>now&&uuid(row.result_trip_id);
 return {requestId:row.id,status:row.status,createdAt:row.created_at,managed:row.input_fingerprint!==null,...(resultAvailable?{draftTripId:row.result_trip_id,draftRevision:row.result_revision,expiresAt:row.result_expires_at}:{}),...(row.status==='saved'&&uuid(row.result_trip_id)?{savedTripId:row.result_trip_id}:{})};
}
export function generationJobAccess(db,ownerId,{clock=Date.now}={}){
 const rowFor=db.prepare('SELECT id,created_at,status,input_fingerprint,result_trip_id,result_revision,result_expires_at FROM owned_attempts WHERE owner_id=? AND id=?');
 const insert=db.prepare("INSERT INTO owned_attempts(owner_id,id,created_at,status,input_fingerprint) VALUES(?,?,?,'started',?)");
 const count=db.prepare('SELECT COUNT(*) AS n FROM owned_attempts WHERE owner_id=?');
 const finish=db.prepare("UPDATE owned_attempts SET status='draft_ready',result_trip_id=?,result_revision=?,result_expires_at=? WHERE owner_id=? AND id=? AND status='started' AND input_fingerprint IS NOT NULL");
 function checkedClock(){const at=clock();if(!time(at)){throw fail('GENERATION_CLOCK_INVALID')}return at}
 function claim(id,normalized){
  requireId(id);
  const at=checkedClock(),fingerprint=generationInputFingerprint(normalized);
  db.exec('BEGIN IMMEDIATE');
  try{
   const row=rowFor.get(ownerId,id);
   if(row){
    if(row.input_fingerprint===null){throw fail('GENERATION_ATTEMPT_ALREADY_RECORDED')}
    if(row.input_fingerprint!==fingerprint){throw fail('GENERATION_REQUEST_ID_REUSED')}
    db.exec('COMMIT');return {created:false,job:view(row,at)};
   }
   if(Number(count.get(ownerId).n)>=10000){throw fail('GENERATION_LEDGER_CAPACITY')}
   insert.run(ownerId,id,at,fingerprint);
   const job=view(rowFor.get(ownerId,id),at);
   db.exec('COMMIT');return {created:true,job};
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 function complete(id,{tripId,revision,expiresAt}={}){
  requireId(id);const now=checkedClock();
  if(!uuid(tripId)||!Number.isSafeInteger(revision)||revision<1||!time(expiresAt)||expiresAt<=now){throw fail('GENERATION_RESULT_INVALID')}
  if(finish.run(tripId,revision,expiresAt,ownerId,id).changes!==1){throw fail('GENERATION_LEDGER_CONFLICT')}
  return view(rowFor.get(ownerId,id),now);
 }
 return Object.freeze({
  claimGenerationJob:claim,
  readGenerationJob:id=>{requireId(id);return view(rowFor.get(ownerId,id),checkedClock())},
  completeGenerationJob:complete
 });
}
