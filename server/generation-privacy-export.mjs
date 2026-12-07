// Export references, never copy short-lived generation bodies into the
// seven-day account export. Reads are scoped to the authenticated owner.
import {createHash} from 'node:crypto';
import {generationDraftsForExport} from './generation-job-store.mjs';
import {normalizeGeneration} from './itinerary-planner.mjs';
const fail=()=>Object.assign(Error('GENERATION_EXPORT_INVALID'),{code:'GENERATION_EXPORT_INVALID',status:500});
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
function retainedInputRows(db,ownerId,at){
 return db.prepare("SELECT q.id,q.body,q.expires_at,a.created_at,a.input_fingerprint FROM owned_generation_queue q JOIN owned_attempts a ON a.owner_id=q.owner_id AND a.id=q.id WHERE q.owner_id=? AND a.status='started' AND q.expires_at>? AND a.input_fingerprint IS NOT NULL UNION ALL SELECT id,resume_input AS body,resume_expires_at AS expires_at,created_at,input_fingerprint FROM owned_attempts WHERE owner_id=? AND status='started' AND resume_expires_at>? AND resume_input IS NOT NULL AND input_fingerprint IS NOT NULL AND NOT EXISTS(SELECT 1 FROM owned_generation_queue q WHERE q.owner_id=owned_attempts.owner_id AND q.id=owned_attempts.id) ORDER BY id").all(ownerId,at,ownerId,at);
}
function checkScope(ownerId,at){
 if(typeof ownerId!=='string'||!ownerId||!Number.isSafeInteger(at)||at<0||at>8640000000000000){throw fail()}
}
export function generationExportReferences(db,ownerId,at){
 checkScope(ownerId,at);
 const pending=retainedInputRows(db,ownerId,at).map(row=>row.id);
 const drafts=generationDraftsForExport(db,ownerId,at).map(d=>({requestId:d.requestId,tripId:d.trip.id,revision:d.trip.revision}));
 return {pending,drafts};
}
function pendingInput(row){
 if(createHash('sha256').update(row.body).digest('hex')!==row.input_fingerprint){throw fail()}
 const stored=JSON.parse(row.body),first=stored.days[0];
 const raw={requestId:row.id,destination:stored.discoveryInput.destination,startDate:first.date,endDate:stored.days.at(-1).date,planning:{basePlace:first.startPlace,zone:first.zone,mode:first.mode,start:first.start,end:first.end},...stored.metadata,...(stored.preferences?{activityPreferences:stored.preferences}:{}),fixedAppointments:stored.days.flatMap(day=>day.activities.map(a=>({id:a.id,date:day.date,title:a.title,place:a.place,start:a.start,duration:a.duration}))).sort((a,b)=>Number(a.id.slice(11))-Number(b.id.slice(11))).map(({id,...appointment})=>appointment),consent:true};
 // The original accepted body is authoritative; validate the projected input
 // with the original acceptance time, not the download time.
 const normalized=normalizeGeneration(raw,{now:row.created_at});
 if(JSON.stringify(normalized)!==row.body){throw fail()}
 return {requestId:row.id,expiresAt:new Date(row.expires_at).toISOString(),input:raw};
}
export function readGenerationExport(db,ownerId,refs,at){
 checkScope(ownerId,at);
 if(!Array.isArray(refs?.pending)||!refs.pending.every(uuid)||!Array.isArray(refs.drafts)||!refs.drafts.every(d=>uuid(d.requestId)&&uuid(d.tripId)&&Number.isSafeInteger(d.revision)&&d.revision>=1)){throw fail()}
 const ids=new Set(refs.pending),drafts=new Map(refs.drafts.map(d=>[d.requestId,d]));
 db.exec('BEGIN');
 try{
  const generationRequests=retainedInputRows(db,ownerId,at).filter(row=>ids.has(row.id)).map(pendingInput);
  const generationDrafts=generationDraftsForExport(db,ownerId,at).filter(d=>{
   const ref=drafts.get(d.requestId);
   return ref?.tripId===d.trip.id&&ref.revision===d.trip.revision;
  });
  db.exec('COMMIT');
  return {generationRequests,generationDrafts};
 }catch(e){db.exec('ROLLBACK');throw e}
}
