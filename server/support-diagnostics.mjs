// #19: deterministic evidence baseline for the support assistant.
// Input is the already-authorized, redacted schedule projection only.
// No model, network, provider calls, persistence or automatic edits.
const MAX_FINDINGS=100,MAX_CANDIDATES=10;
const minute=x=>Number.isSafeInteger(x)&&x>=0&&x<=1440;
const activity=i=>i.kind==='activity'||i.kind==='booking';
const priority={critical:0,high:1,review:2};
const bounds=(d,i)=>[Math.max(d.start,i.earliest??d.start),Math.min(d.end,i.latest??d.end)];
function availableStart(d,item,items){
 const [lo,hi]=bounds(d,item);
 let cursor=lo;
 for(const b of items.filter(x=>x.id!==item.id).sort((a,b)=>a.start-b.start)){
  if(cursor+item.duration<=Math.min(hi,b.start)&&cursor!==item.start)return cursor;
  cursor=Math.max(cursor,b.start+b.duration);
  if(cursor>hi)return null;
 }
 return cursor+item.duration<=hi&&cursor!==item.start?cursor:null;
}
export function diagnoseSupportSchedule(schedule){
 if(!schedule?.readOnly||schedule.placesRedacted!==true||!Number.isSafeInteger(schedule.revision)||!Array.isArray(schedule.days))
  throw Object.assign(Error('SUPPORT_DIAGNOSIS_INPUT_INVALID'),{code:'SUPPORT_DIAGNOSIS_INPUT_INVALID'});
 const findings=[],candidates=[],seenCandidates=new Set();
 const add=(d,code,severity,evidence,itemAliases,details={})=>{
  findings.push({dayAlias:d.id,code,severity,evidence,itemAliases,...details});
 };
 for(const d of schedule.days){
  const items=d.items.filter(activity);
  const conflicts=new Set();
  let prior=null;
  for(const i of [...items].sort((a,b)=>a.start-b.start)){
   if(!minute(i.start)||!Number.isSafeInteger(i.duration)||i.duration<=0)continue;
   const [lo,hi]=bounds(d,i);
   if(i.start<lo||i.start+i.duration>hi){
    add(d,'OUTSIDE_WINDOW',i.protected?'critical':'high','schedule_constraint',[i.id]);
    if(!i.protected)conflicts.add(i.id);
   }
   if(prior&&i.start<prior.start+prior.duration){
    add(d,'TIME_OVERLAP',i.protected&&prior.protected?'critical':'high','schedule_constraint',[prior.id,i.id],
     {overlapMinutes:Math.min(i.start+i.duration,prior.start+prior.duration)-i.start});
    for(const x of [prior,i])if(!x.protected)conflicts.add(x.id);
   }
   if(!prior||i.start+i.duration>prior.start+prior.duration)prior=i;
   if(!i.completed&&i.kind==='activity'&&i.availabilityConfirmed!==true)
    add(d,'AVAILABILITY_NOT_CONFIRMED','review','missing_evidence',[i.id]);
  }
  for(const edge of d.items.filter(i=>i.kind==='transition')){
   if(edge.status==='historical_transition_not_rechecked')continue;
   if(edge.verified!==true)
    add(d,'ROUTE_REVIEW_REQUIRED','review','missing_evidence',[edge.id]);
  }
  // Do not propose ordinary edits of an active day. Same-day free slots
  // are merely temporal candidates; route and opening-hours checks remain.
  if(items.some(i=>i.completed))continue;
  for(const i of items.filter(x=>conflicts.has(x.id)&&!x.protected)){
   const start=availableStart(d,i,items),key=d.id+'|'+i.id;
   if(start===null||seenCandidates.has(key)||candidates.length>=MAX_CANDIDATES)continue;
   seenCandidates.add(key);
   candidates.push({kind:'move',baseRevision:schedule.revision,dayAlias:d.id,itemAlias:i.id,
    start,reason:'conflict',status:'temporal_candidate',requiresValidation:true});
  }
 }
 findings.sort((a,b)=>priority[a.severity]-priority[b.severity]);
 const counts={critical:0,high:0,review:0};
 for(const f of findings)counts[f.severity]++;
 return {revision:schedule.revision,method:'deterministic_schedule_diagnostics',counts,
  findings:findings.slice(0,MAX_FINDINGS),findingsTruncated:findings.length>MAX_FINDINGS,
  candidates,readOnly:true,canAutoApply:false,externalModelUsed:false,
  limitations:['NO_LIVE_AVAILABILITY_CHECK','NO_LIVE_ROUTE_CHECK','NO_LOCATION_OR_PREFERENCE_ASSESSMENT','CANDIDATES_REQUIRE_EXISTING_REPAIR_VALIDATION']};
}
