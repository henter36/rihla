import {isNativeUnifiedTrip} from './unified-trip-record.mjs';
import {isNativeReferenceTrip} from './owned-trip-record-reader.mjs';
// #19: durable support case registry on the owner-scoped SQLite database.
// Principal and staff directory MUST come from trusted server authentication.
// No public HTTP endpoint or proactive access. Schedule reads are restricted and audited.
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {SUPPORT_MAX_DURATION_MS,authorizeSchedule} from './schedule-access.mjs';
import {readTripRecord,projectTrip,makeTripRecord} from './trip-model.mjs';
import {recordSupportApproval} from './support-approval.mjs';
import {createRouteReviews} from './route-review.mjs';
import {previewPrivateEdit} from './private-edits.mjs';
import {diagnoseSupportSchedule} from './support-diagnostics.mjs';
const fail=code=>Object.assign(Error(code),{code});
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const role=(p,r)=>id(p?.id)&&Array.isArray(p.roles)&&p.roles.includes(r);
const categories=new Set(['generation','schedule','route','booking_status','technical','other']);
const priorities=new Set(['normal','high']);
const time=x=>Number.isSafeInteger(x)&&x>=0;
const view=r=>r?{id:r.id,tripId:r.trip_id,ownerId:r.owner_id,staffId:r.staff_id,
 category:r.category,priority:r.priority,status:r.status,issuedAt:r.issued_at,
 expiresAt:r.expires_at,scopes:r.propose?['read_schedule','propose_schedule']:['read_schedule'],
 basis:'traveler_request',grantedBy:r.owner_id}:null;

export function openSupportCases(path,{clock=Date.now,lookupStaff,route}={}){
 // Explicit route adapter only; never fall back to a live provider here.
 const reviews=createRouteReviews({clock,route:route??(async()=>{throw fail('SUPPORT_ROUTE_NOT_CONFIGURED')})});
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
  try{
   if(!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='owned_trips'").get()||
      db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='trips'").get())throw fail('SUPPORT_OWNED_DATABASE_REQUIRED');
   db.exec(`
    CREATE TABLE IF NOT EXISTS support_cases(
      id TEXT PRIMARY KEY NOT NULL,trip_id TEXT NOT NULL,owner_id TEXT NOT NULL,staff_id TEXT,
      category TEXT NOT NULL,priority TEXT NOT NULL CHECK(priority IN ('normal','high')),
      status TEXT NOT NULL CHECK(status IN ('pending','active','closed','revoked','expired')),
      issued_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,propose INTEGER NOT NULL CHECK(propose IN (0,1)),
      FOREIGN KEY(owner_id,trip_id) REFERENCES owned_trips(owner_id,id));
    CREATE INDEX IF NOT EXISTS support_cases_owner ON support_cases(owner_id);
    CREATE INDEX IF NOT EXISTS support_cases_staff ON support_cases(staff_id,status);
    CREATE TABLE IF NOT EXISTS support_audit(
      seq INTEGER PRIMARY KEY,case_id TEXT NOT NULL,actor_id TEXT NOT NULL,action TEXT NOT NULL,at INTEGER NOT NULL,
      FOREIGN KEY(case_id) REFERENCES support_cases(id));
    CREATE TABLE IF NOT EXISTS support_revocation_fallback(
      case_id TEXT PRIMARY KEY NOT NULL REFERENCES support_cases(id),actor_id TEXT NOT NULL,at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS support_access_audit(
      seq INTEGER PRIMARY KEY,case_id TEXT,actor_id TEXT,trip_id TEXT,action TEXT NOT NULL,
      outcome TEXT NOT NULL CHECK(outcome IN ('allowed','denied')),reason TEXT NOT NULL,at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS support_access_case ON support_access_audit(case_id,seq);
    CREATE TABLE IF NOT EXISTS support_repairs(
      id TEXT PRIMARY KEY NOT NULL,case_id TEXT NOT NULL REFERENCES support_cases(id),
      staff_id TEXT NOT NULL,base_revision INTEGER NOT NULL,intent TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','rejected','handed_off')),
      created_at INTEGER NOT NULL,owner_proposal_id TEXT);
    CREATE INDEX IF NOT EXISTS support_repairs_case ON support_repairs(case_id,created_at);
    CREATE TABLE IF NOT EXISTS support_repair_results(
      repair_id TEXT PRIMARY KEY NOT NULL REFERENCES support_repairs(id),
      applied_revision INTEGER NOT NULL,applied_at INTEGER NOT NULL,actor_id TEXT NOT NULL);
   `);
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e}
 }catch(e){db.close();throw e}
 const now=()=>{const n=clock();if(!time(n))throw fail('SUPPORT_CLOCK_INVALID');return n};
 // In the unified session fixture, deleting/disabled travelers cannot
 // be accessed even by a previously assigned support principal. The
 // standalone staff fixture has no session registry and keeps its policy.
 const guarded=()=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='session_accounts'").get();
 const ownerLive=id=>!guarded()||db.prepare('SELECT enabled FROM session_accounts WHERE id=?').get(id)?.enabled===1;
 const get=caseId=>{
  const row=db.prepare('SELECT * FROM support_cases WHERE id=?').get(caseId);
  return row&&ownerLive(row.owner_id)?row:null;
 };
 const auditIdentity=(principal,caseId,row)=>{
  if(!guarded()){return [caseId,principal.id]}
  const actor=role(principal,'traveler')&&!ownerLive(principal.id)?null:principal.id;
  return [row?caseId:null,actor];
 };
 const audit=(caseId,actorId,action,n)=>{
  db.prepare('INSERT INTO support_audit(case_id,actor_id,action,at) VALUES(?,?,?,?)').run(caseId,actorId,action,n);
 };
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}};
 const visible=(p,r)=>r&&(role(p,'traveler')&&r.owner_id===p.id||role(p,'support')&&r.staff_id===p.id||role(p,'support_dispatch'));
 // Expiry is evaluated even if a scheduled cleanup has not run.
 const effective=(r,n)=>r&&['pending','active'].includes(r.status)&&r.expires_at<=n?{...r,status:'expired'}:r;
 const tripFor=r=>{
  const row=db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? AND id=?').get(r.owner_id,r.trip_id);
  if(!row)throw fail('SUPPORT_TRIP_NOT_FOUND');
  const record=readTripRecord(JSON.parse(row.body));
  if(record.trip.id!==row.id||record.trip.revision!==row.revision)throw fail('TRIP_RECORD_MISMATCH');
  return record.trip;
 };
 const staffActive=p=>{
  const staff=typeof lookupStaff==='function'?lookupStaff(p?.id):null;
  return role(p,'support')&&staff?.id===p.id&&staff.enabled===true&&role(staff,'support');
 };
 const liveCase=(r,n)=>r&&r.status==='active'&&r.issued_at<=n&&r.expires_at>n;
 const repairRow=(caseId,repairId)=>db.prepare('SELECT * FROM support_repairs WHERE case_id=? AND id=?').get(caseId,repairId);
 const repairResult=id=>db.prepare('SELECT applied_revision,applied_at FROM support_repair_results WHERE repair_id=?').get(id);
 const repairView=(r,t)=>({id:r.id,caseId:r.case_id,baseRevision:r.base_revision,
  status:repairResult(r.id)?'applied':r.status==='pending'&&t.revision!==r.base_revision?'stale':r.status,
  ...JSON.parse(r.intent),createdAt:r.created_at,routeReviewRequired:!repairResult(r.id),applied:!!repairResult(r.id),
  ...(repairResult(r.id)?{appliedRevision:repairResult(r.id).applied_revision,appliedAt:repairResult(r.id).applied_at}:{})});
 const ownerHandoff=(principal,caseId,repairId)=>{
  const r=get(caseId);
  if(!r||!role(principal,'traveler')||r.owner_id!==principal.id)throw fail('SUPPORT_FORBIDDEN');
  const x=repairRow(caseId,repairId);
  if(!x||x.status!=='handed_off'||!x.owner_proposal_id||repairResult(repairId))throw fail('SUPPORT_REPAIR_UNAVAILABLE');
  const row=db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? AND id=?').get(r.owner_id,r.trip_id);
  if(!row)throw fail('SUPPORT_TRIP_NOT_FOUND');
  const record=readTripRecord(JSON.parse(row.body)),t=record.trip;
  if(t.id!==row.id||t.revision!==row.revision)throw fail('TRIP_RECORD_MISMATCH');
  if(t.revision!==x.base_revision)throw fail('SUPPORT_REPAIR_STALE');
  const pr=db.prepare('SELECT body,base_revision FROM owned_proposals WHERE owner_id=? AND trip_id=? AND id=?').get(r.owner_id,r.trip_id,x.owner_proposal_id);
  if(!pr||pr.base_revision!==t.revision)throw fail('SUPPORT_REPAIR_STALE');
  const proposal=JSON.parse(pr.body);
  if(proposal.requiresRouteReview!==true)throw fail('SUPPORT_REPAIR_BLOCKED');
  return {r,x,record,t,proposal};
 };
 const repairPreview=(t,input,n)=>{
  // Resolve revision-local aliases exactly as in the redacted schedule.
  const dIndex=Number(input.dayAlias?.match(/^day-([1-9][0-9]*)$/)?.[1])-1;
  const model=projectTrip(t),d=model.days[dIndex];
  if(!d)throw fail('SUPPORT_INPUT_INVALID');
  const items=d.items.filter(i=>i.kind!=='note');
  const itemIndex=items.findIndex((i,index)=>input.itemAlias===input.dayAlias+'-item-'+(index+1));
  const item=items[itemIndex];
  if(!item||item.kind!=='activity'||item.protected)throw fail('SUPPORT_REPAIR_PROTECTED');
  // First slice only moves within the same day or removes a flexible activity.
  // Never send raw identifiers, location data, or engine error messages to staff.
  const edit={kind:input.kind,baseRevision:input.baseRevision,activityId:item.activityId,
   ...(input.kind==='move'?{dayId:t.days[dIndex].id,start:input.start}:{})};
  let preview;
  try{preview=previewPrivateEdit(t,edit,{now:n})}
  catch(e){if(e.code==='EDIT_PROTECTED_ACTIVITY')throw fail('SUPPORT_REPAIR_PROTECTED');throw fail('SUPPORT_REPAIR_BLOCKED')}
  if(preview.status!=='edit_preview'||!preview.proposal?.requiresRouteReview)throw fail('SUPPORT_REPAIR_BLOCKED');
  return {proposal:preview.proposal,beforeStart:item.start,afterStart:input.kind==='move'?input.start:null};
 };
 const readSupportSchedule=(principal,caseId,purpose='read_schedule')=>{
   if(!id(principal?.id)||!id(caseId))throw fail('SUPPORT_FORBIDDEN');
   const n=now();
   const result=tx(()=>{
    const r=effective(get(caseId),n);
    // Resolve current staff status on every read, not from a cached grant or
    // caller-supplied role. Do not let the owner shortcut authorize this route.
    const staff=typeof lookupStaff==='function'?lookupStaff(principal.id):null;
    const activeStaff=role(principal,'support')&&staff?.id===principal.id&&staff.enabled===true&&role(staff,'support');
    const actor={id:principal.id,roles:activeStaff?['support']:[]};
    const writeAudit=e=>{
     db.prepare('INSERT INTO support_access_audit(case_id,actor_id,trip_id,action,outcome,reason,at) VALUES(?,?,?,?,?,?,?)')
      .run(...auditIdentity(principal,caseId,r),e.tripId,purpose,e.outcome,e.reason,n);
     return true;
    };
    // Unknown case and wrong role are denied without loading trip content.
    const grant=view(r),trip=r?{id:r.trip_id,ownerId:r.owner_id}:null;
    if(!r||!activeStaff){
     writeAudit({tripId:r?.trip_id??null,action:'read_schedule',outcome:'denied',reason:!r?'case_unavailable':'role_required'});
     return {denied:true};
    }
    const decision=authorizeSchedule({principal:actor,trip,grant,action:'read_schedule',now:n,writeAudit});
    if(!decision.allowed){
     if(decision.reason==='audit_unavailable')throw fail('SUPPORT_AUDIT_UNAVAILABLE');
     return {denied:true};
    }
    const row=db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? AND id=?').get(r.owner_id,r.trip_id);
    if(!row)throw fail('SUPPORT_TRIP_NOT_FOUND');
    const record=readTripRecord(JSON.parse(row.body));
    if(record.trip.id!==row.id||record.trip.revision!==row.revision)throw fail('TRIP_RECORD_MISMATCH');
    const model=projectTrip(record);
    // Strict allowlist. Schedule titles are user-entered and may themselves
    // contain personal text; the grant must explicitly cover schedule content.
    // Exclude raw place strings (may be private addresses), notes, booking
    // references, origin/destination addresses, raw routes and source payloads.
    const days=model.days.map((d,dayIndex)=>{
     const dayId='day-'+(dayIndex+1),items=d.items.filter(i=>i.kind!=='note');
     const aliases=new Map(items.map((i,index)=>[i.id,dayId+'-item-'+(index+1)]));
     const alias=x=>x==='$start'?dayId+'-start':x==='$end'?dayId+'-end':aliases.get(x)??null;
     return {id:dayId,date:d.date,zone:d.zone,start:d.start,end:d.end,mode:d.mode,
      items:items.map(i=>i.kind==='transition'?
       {id:alias(i.id),kind:i.kind,fromItemId:alias(i.fromItemId),toItemId:alias(i.toItemId),mode:i.mode,earliestDeparture:i.earliestDeparture,arrivalDeadline:i.arrivalDeadline,status:i.status,verified:i.verified}:
       {id:alias(i.id),kind:i.kind,title:i.title,start:i.start,duration:i.duration,earliest:i.earliest,latest:i.latest,protected:i.protected,completed:i.completed,fixed:i.fixed,status:i.status,availabilityConfirmed:i.availabilityConfirmed})};
    });
    return {caseId,tripId:model.id,revision:model.revision,days,readOnly:true,placesRedacted:true};
   });
   // Throw only AFTER the denial audit has committed.
   if(result.denied)throw fail('SUPPORT_FORBIDDEN');
   return result;
 };
 return Object.freeze({
  request(principal,{tripId,category,allowProposal=false,duration=SUPPORT_MAX_DURATION_MS}={}){
   if(!role(principal,'traveler'))throw fail('SUPPORT_FORBIDDEN');
   if(!id(tripId)||!categories.has(category)||typeof allowProposal!=='boolean'||!Number.isSafeInteger(duration)||duration<=0||duration>SUPPORT_MAX_DURATION_MS)throw fail('SUPPORT_INPUT_INVALID');
   const n=now(),expires=n+duration;if(!time(expires))throw fail('SUPPORT_CLOCK_INVALID');
   return tx(()=>{
    if(!ownerLive(principal.id))throw fail('SUPPORT_TRIP_NOT_FOUND');
    const record=db.prepare('SELECT body FROM owned_trips WHERE id=? AND owner_id=?').get(tripId,principal.id);
    if(!record)throw fail('SUPPORT_TRIP_NOT_FOUND');
    if(isNativeReferenceTrip(JSON.parse(record.body)))throw fail('REFERENCE_TRIP_REQUIRES_NATIVE_READER');
    if(isNativeUnifiedTrip(JSON.parse(record.body)))throw fail('UNIFIED_TRIP_REQUIRES_NATIVE_READER');
    if(db.prepare("SELECT 1 FROM support_cases WHERE owner_id=? AND trip_id=? AND status IN ('pending','active') AND expires_at>?").get(principal.id,tripId,n))throw fail('SUPPORT_CASE_ALREADY_OPEN');
    const caseId=randomUUID();
    db.prepare("INSERT INTO support_cases VALUES(?,?,?,NULL,?,'normal','pending',?,?,?)").run(caseId,tripId,principal.id,category,n,expires,allowProposal?1:0);
    audit(caseId,principal.id,'requested',n);return view(get(caseId));
   });
  },
  assign(principal,caseId,staffId,{priority='normal'}={}){
   if(!role(principal,'support_dispatch'))throw fail('SUPPORT_FORBIDDEN');
   if(!id(caseId)||!id(staffId)||!priorities.has(priority))throw fail('SUPPORT_INPUT_INVALID');
   // Directory is an injected trusted synchronous server adapter, not client roles.
   const staff=typeof lookupStaff==='function'?lookupStaff(staffId):null;
   if(staff?.id!==staffId||!role(staff,'support')||staff.enabled!==true)throw fail('SUPPORT_STAFF_INVALID');
   const n=now();
   return tx(()=>{
    const r=effective(get(caseId),n);
    if(!r||r.status!=='pending'||staffId===r.owner_id)throw fail('SUPPORT_CASE_NOT_ASSIGNABLE');
    db.prepare("UPDATE support_cases SET staff_id=?,priority=?,status='active' WHERE id=?").run(staffId,priority,caseId);
    audit(caseId,principal.id,'assigned',n);return view(get(caseId));
   });
  },
  get(principal,caseId){
   if(!id(caseId))return null;
   const r=effective(get(caseId),now());return visible(principal,r)?view(r):null;
  },
  list(principal){
   const n=now();
   if(!id(principal?.id))return [];
   const rows=role(principal,'support_dispatch')?db.prepare('SELECT * FROM support_cases ORDER BY issued_at DESC,id LIMIT 200').all():
    role(principal,'traveler')&&role(principal,'support')?db.prepare('SELECT * FROM support_cases WHERE owner_id=? OR staff_id=? ORDER BY issued_at DESC,id LIMIT 200').all(principal.id,principal.id):
    role(principal,'traveler')?db.prepare('SELECT * FROM support_cases WHERE owner_id=? ORDER BY issued_at DESC,id LIMIT 200').all(principal.id):
    role(principal,'support')?db.prepare('SELECT * FROM support_cases WHERE staff_id=? ORDER BY issued_at DESC,id LIMIT 200').all(principal.id):[];
   return rows.filter(r=>ownerLive(r.owner_id)).map(r=>view(effective(r,n)));
  },
  end(principal,caseId,action){
   if(!id(caseId)||!['close','revoke'].includes(action))throw fail('SUPPORT_INPUT_INVALID');
   const n=now();
   return tx(()=>{
    const r=effective(get(caseId),n);
    const owner=r&&role(principal,'traveler')&&r.owner_id===principal.id;
    const staff=r&&role(principal,'support')&&r.staff_id===principal.id;
    if(!r||!(owner||action==='close'&&staff))throw fail('SUPPORT_FORBIDDEN');
    if(!['pending','active'].includes(r.status))throw fail('SUPPORT_CASE_INACTIVE');
    db.prepare('UPDATE support_cases SET status=? WHERE id=?').run(action==='close'?'closed':'revoked',caseId);
    let auditStatus='recorded';
    try{audit(caseId,principal.id,action==='close'?'closed':'revoked',n)}
    catch(e){
     if(action!=='revoke')throw e;
     // A traveler revocation must not be undone merely because the primary
     // audit insert fails. Record the exceptional event separately.
     db.prepare('INSERT INTO support_revocation_fallback VALUES(?,?,?)').run(caseId,principal.id,n);
     auditStatus='fallback_recorded';
    }
    return {...view(get(caseId)),auditStatus};
   });
  },
  readSchedule(principal,caseId){return readSupportSchedule(principal,caseId)},
  diagnoseSchedule(principal,caseId){
   const schedule=readSupportSchedule(principal,caseId,'diagnose_schedule');
   return diagnoseSupportSchedule(schedule);
  },
  proposeRepair(principal,caseId,input){
   if(!id(principal?.id)||!id(caseId))throw fail('SUPPORT_FORBIDDEN');
   const n=now();
   const result=tx(()=>{
    const r=effective(get(caseId),n);
    const writeAudit=e=>{
     db.prepare('INSERT INTO support_access_audit(case_id,actor_id,trip_id,action,outcome,reason,at) VALUES(?,?,?,?,?,?,?)')
      .run(...auditIdentity(principal,caseId,r),e.tripId??null,'propose_schedule',e.outcome,e.reason,n);
     return true;
    };
    if(!r||!staffActive(principal)){
     writeAudit({tripId:r?.trip_id,outcome:'denied',reason:'role_required'});return {denied:true};
    }
    const decision=authorizeSchedule({principal:{id:principal.id,roles:['support']},trip:{id:r.trip_id,ownerId:r.owner_id},grant:view(r),action:'propose_schedule',now:n,writeAudit});
    if(!decision.allowed){
     if(decision.reason==='audit_unavailable')throw fail('SUPPORT_AUDIT_UNAVAILABLE');
     return {denied:true};
    }
    if(!input||typeof input!=='object'||Array.isArray(input)||
       !['move','remove'].includes(input.kind)||!Number.isSafeInteger(input.baseRevision)||
       typeof input.dayAlias!=='string'||typeof input.itemAlias!=='string'||
       !['timing','conflict','route','user_request'].includes(input.reason)||
       Object.keys(input).some(k=>!['kind','baseRevision','dayAlias','itemAlias','reason',...(input.kind==='move'?['start']:[])].includes(k))||
       input.kind==='move'&&(!Number.isSafeInteger(input.start)||input.start<0||input.start>1439))throw fail('SUPPORT_INPUT_INVALID');
    const t=tripFor(r);
    if(t.revision!==input.baseRevision)throw fail('SUPPORT_REPAIR_STALE');
    if(Number(db.prepare('SELECT COUNT(*) AS n FROM support_repairs WHERE case_id=?').get(caseId).n)>=20)throw fail('SUPPORT_REPAIR_CAPACITY');
    const preview=repairPreview(t,input,n);
    if(input.kind==='move'&&preview.beforeStart===preview.afterStart)throw fail('SUPPORT_REPAIR_BLOCKED');
    const repairId=randomUUID();
    const intent={kind:input.kind,dayAlias:input.dayAlias,itemAlias:input.itemAlias,reason:input.reason,
      beforeStart:preview.beforeStart,...(input.kind==='move'?{start:input.start}:{})};
    db.prepare("INSERT INTO support_repairs VALUES(?,?,?,?,?,'pending',?,NULL)").run(repairId,caseId,principal.id,t.revision,JSON.stringify(intent),n);
    audit(caseId,principal.id,'repair_proposed',n);
    return repairView(repairRow(caseId,repairId),t);
   });
   if(result.denied)throw fail('SUPPORT_FORBIDDEN');return result;
  },
  listRepairs(principal,caseId){
   const r=get(caseId),n=now();
   // Owner can review the history after closure, but only a live case may
   // be handed off for further review. Staff reads use the audited schedule
   // route; this list is owner-only.
   if(!r||!role(principal,'traveler')||r.owner_id!==principal.id)throw fail('SUPPORT_FORBIDDEN');
   const t=tripFor(r);
   const model=projectTrip(t);
   return db.prepare('SELECT * FROM support_repairs WHERE case_id=? ORDER BY created_at DESC,id').all(caseId)
    .map(x=>{
     const result=repairView(x,t),sameRevision=x.base_revision===t.revision;
     const dayIndex=Number(result.dayAlias?.match(/^day-([1-9][0-9]*)$/)?.[1])-1;
     const day=model.days[dayIndex];
     const itemIndex=Number(result.itemAlias?.match(/^day-[1-9][0-9]*-item-([1-9][0-9]*)$/)?.[1])-1;
     const item=sameRevision?day?.items.filter(i=>i.kind!=='note')[itemIndex]:null;
     return {...result,...(x.owner_proposal_id?{proposalId:x.owner_proposal_id}:{}),
      ...(item?.kind==='activity'?{activityTitle:item.title,date:day.date}:{}),
      canRequestRouteReview:liveCase(r,n)&&x.status==='pending'&&sameRevision,
      canContinueRouteReview:x.status==='handed_off'&&sameRevision&&!result.applied,
      canReject:x.status==='pending'&&sameRevision};
    });
  },
  repairProgress(principal,caseId){
   // No schedule, title, time, revision, proposal ID or owner details in this
   // view. It is limited to the currently assigned support employee and a
   // live case. Revocation/expiry denies further access even to progress.
   if(!id(principal?.id)||!id(caseId))throw fail('SUPPORT_FORBIDDEN');
   const n=now();
   const result=tx(()=>{
    const r=get(caseId);
    const permitted=liveCase(r,n)&&r.staff_id===principal.id&&staffActive(principal);
    db.prepare('INSERT INTO support_access_audit(case_id,actor_id,trip_id,action,outcome,reason,at) VALUES(?,?,?,?,?,?,?)')
     .run(...auditIdentity(principal,caseId,r),r?.trip_id??null,'repair_progress',permitted?'allowed':'denied',permitted?'support_case':'case_or_role_invalid',n);
    if(!permitted)return {denied:true};
    const rows=db.prepare('SELECT x.status,y.repair_id AS applied FROM support_repairs x LEFT JOIN support_repair_results y ON y.repair_id=x.id WHERE x.case_id=? AND x.staff_id=?').all(caseId,principal.id);
    const counts={pending:0,rejected:0,handed_off:0,applied:0};
    for(const x of rows)counts[x.applied?'applied':x.status]++;
    return {counts,caseStatus:'active',containsSchedule:false};
   });
   if(result.denied)throw fail('SUPPORT_FORBIDDEN');
   return result;
  },
  decideRepair(principal,caseId,{repairId,decision,baseRevision}={}){
   if(!id(caseId)||!id(repairId)||!['review','reject'].includes(decision)||!Number.isSafeInteger(baseRevision))throw fail('SUPPORT_INPUT_INVALID');
   const n=now();
   return tx(()=>{
    const r=get(caseId);
    if(!r||!role(principal,'traveler')||r.owner_id!==principal.id)throw fail('SUPPORT_FORBIDDEN');
    const x=repairRow(caseId,repairId);
    if(!x||x.status!=='pending')throw fail('SUPPORT_REPAIR_UNAVAILABLE');
    const t=tripFor(r);
    if(x.base_revision!==baseRevision||t.revision!==baseRevision)throw fail('SUPPORT_REPAIR_STALE');
    if(decision==='reject'){
     db.prepare("UPDATE support_repairs SET status='rejected' WHERE id=?").run(repairId);
     audit(caseId,principal.id,'repair_rejected',n);return repairView(repairRow(caseId,repairId),t);
    }
    if(!liveCase(r,n)||!r.propose)throw fail('SUPPORT_CASE_INACTIVE');
    const staff=typeof lookupStaff==='function'?lookupStaff(x.staff_id):null;
    if(r.staff_id!==x.staff_id||staff?.id!==x.staff_id||staff.enabled!==true||!role(staff,'support'))throw fail('SUPPORT_CASE_INACTIVE');
    const intent=JSON.parse(x.intent),preview=repairPreview(t,{...intent,baseRevision},n);
    const proposalId=randomUUID();
    // Existing owner-scoped route-review/approve path handles actual approval.
    // This transaction creates a normal pending proposal, never updates trips.
    db.prepare('INSERT INTO owned_proposals VALUES(?,?,?,?,?)').run(r.owner_id,proposalId,r.trip_id,t.revision,JSON.stringify(preview.proposal));
    db.prepare("UPDATE support_repairs SET status='handed_off',owner_proposal_id=? WHERE id=?").run(proposalId,repairId);
    audit(caseId,principal.id,'repair_sent_to_route_review',n);
    return {...repairView(repairRow(caseId,repairId),t),proposalId};
   });
  },
  repairRouteTemplate(principal,caseId,repairId){
   const {t,proposal}=ownerHandoff(principal,caseId,repairId);
   return reviews.template(t,proposal);
  },
  async reviewRepairRoute(principal,caseId,repairId,selection){
   const {t,x,proposal}=ownerHandoff(principal,caseId,repairId);
   const result=await reviews.review(t,x.owner_proposal_id,proposal,selection,{env:Object.freeze({}),fetcher:async()=>{throw fail('SUPPORT_NETWORK_DISABLED')}});
   // Recheck revision and ownership after the asynchronous review.
   ownerHandoff(principal,caseId,repairId);
   return result;
  },
  approveRepair(principal,caseId,repairId,input){
   if(!input||Object.keys(input).length!==2||input.acceptRepair!==true||!id(input.reviewId))throw fail('SUPPORT_INPUT_INVALID');
   const n=now();
   return tx(()=>{
    const {r,x,record,t,proposal}=ownerHandoff(principal,caseId,repairId);
    const result=reviews.approve(t,x.owner_proposal_id,proposal,input.reviewId,(approved,rev,choices)=>{
     const next=makeTripRecord(approved,record.notes,choices);
     if(db.prepare('UPDATE owned_trips SET revision=?,body=? WHERE owner_id=? AND id=? AND revision=?').run(approved.revision,JSON.stringify(next),r.owner_id,r.trip_id,rev).changes!==1)return false;
     recordSupportApproval(db,{ownerId:r.owner_id,tripId:r.trip_id,proposalId:x.owner_proposal_id,baseRevision:rev,appliedRevision:approved.revision,at:n});
     return true;
    });
    return {...result,repair:repairView(x,result.trip)};
   });
  },
  accessHistory(principal,caseId){
   if(!id(caseId))return [];
   const r=get(caseId);
   const owner=r&&role(principal,'traveler')&&principal.id===r.owner_id;
   if(guarded()&&!r){return []}
   if(!owner&&!role(principal,'support_audit'))return [];
   return db.prepare('SELECT actor_id AS actorId,action,outcome,reason,at FROM support_access_audit WHERE case_id=? AND (?=0 OR outcome=\'allowed\') ORDER BY seq DESC LIMIT 500').all(caseId,owner&&!role(principal,'support_audit')?1:0);
  },
  history(principal,caseId){
   if(!id(caseId))return [];
   const r=get(caseId);
   if(!r||!(role(principal,'traveler')&&principal.id===r.owner_id||role(principal,'support_audit')))return [];
   return db.prepare("SELECT actor_id AS actorId,action,at FROM (SELECT actor_id,action,at,seq FROM support_audit WHERE case_id=? UNION ALL SELECT actor_id,'revoked',at,9223372036854775807 FROM support_revocation_fallback WHERE case_id=?) ORDER BY seq LIMIT 500").all(caseId,caseId);
  },
  close:()=>db.close()
 });
}
