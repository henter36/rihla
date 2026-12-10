// Focused replacement is a draft-local continuation, not a new itinerary.
import {createHash} from 'node:crypto';
import {replacementSearchTarget} from './replacement-discovery.mjs';
const rejected=o=>['day_route_conflict','local_route_conflict'].includes(o.routeCheck.status)||['PUBLISHED_POINT_ROUTE_CONFLICT','VISIT_EVIDENCE_REQUIRED'].includes(o.routeCheck.reason);
export function needsFocusedReplacement(result){
 return !result.searchLimited&&result.options.every(rejected);
}
const identity=c=>JSON.stringify([c.name,c.place].map(s=>s.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()));
const valid=c=>typeof c?.id==='string'&&c.id.length>0&&c.id.length<=100&&!c.id.startsWith('user-fixed-')&&typeof c.name==='string'&&c.name.length>0&&c.name.length<=500&&typeof c.place==='string'&&c.place.length>0&&c.place.length<=500;
function novelRecords(existing,records){
 const ids=new Set(existing.map(c=>c.id)),names=new Set(existing.map(identity)),out=[];
 for(const c of records){
  if(!valid(c)||ids.has(c.id)||names.has(identity(c)))continue;
  ids.add(c.id);names.add(identity(c));out.push(c);
 }
 return out;
}
const sameHosts=(a,b)=>b instanceof Set&&a.size===b.size&&[...a].every(host=>b.has(host));
function reviewedAddition(d,result){
 const ctx=d.verificationContext,next=result?.verificationContext;
 if(result?.status!=='focused_replacement_reviewed'||!Array.isArray(result.records)||next?.destination!==ctx.destination||!sameHosts(ctx.hosts,next.hosts)||!Array.isArray(next.inspection?.pages))return;
 const novel=novelRecords(d.records,result.records);
 if(!novel.length)return;
 const ids=new Set(novel.map(c=>c.id));
 const pages=next.inspection.pages.map(p=>({...p,activities:(p.activities??[]).filter(a=>ids.has(a.activityId))})).filter(p=>p.activities.length);
 return {records:[...d.records,...novel],verificationContext:{...ctx,inspection:{pages:[...ctx.inspection.pages,...pages]}}};
}
// Queue requests on this draft so concurrent different gaps cannot allocate
// the same candidate IDs. The same public gap shares one attempt, including
// an empty or unavailable result, for the lifetime of this draft.
export function focusedGapFingerprint(target){
 return createHash('sha256').update(JSON.stringify([target.input.destination,target.gap])).digest('hex');
}
function gapSession(d,target,task){
 d.focusedAttempts??=new Map();
 const key=focusedGapFingerprint(target);
 if(d.focusedAttempts.has(key))return d.focusedAttempts.get(key);
 const pending=(d.focusedTail??Promise.resolve()).then(task);
 d.focusedAttempts.set(key,pending);
 d.focusedTail=pending.catch(()=>{});
 return pending;
}
export async function discoverFocusedGap(d,prepared,{research,current,env,fetcher,clock,rest,reserve,claimAttempt,checkpointResult}){
 const context=d.verificationContext;
 if(!research||!context?.hosts?.size)return;
 const target=replacementSearchTarget({trip:d.preview.trip,dayId:prepared.dayId,activityId:prepared.replaced.activityId,records:d.records,discoveryInput:d.discoveryInput,now:clock(),rest:Math.max(rest,d.preferences?.minGapMinutes??0),reserve});
 if(!target)return;
 return discoverFocusedTarget(d,target,{research,current,env,fetcher,clock,claimAttempt,checkpointResult});
}
// Shared owner-scoped claim and durable result path, no new provider.
export async function discoverFocusedTarget(d,target,{research,current,env,fetcher,clock,claimAttempt,checkpointResult}){
 const context=d.verificationContext;
 if(!research||!context?.hosts?.size||!target)return;
 await gapSession(d,target,async()=>{
  if(!current())return;
  if(claimAttempt&&!claimAttempt(d.requestId,d.preview.trip.revision,focusedGapFingerprint(target)))return;
  const result=await Promise.resolve().then(()=>research({target,records:d.records,hosts:context.hosts,registry:context.registry,env,fetcher,clock})).catch(()=>null);
  if(!current())return;
  const addition=reviewedAddition(d,result);
  if(!addition)return;
  if(checkpointResult){
   const token=checkpointResult(d.requestId,d.preview.trip.revision,focusedGapFingerprint(target),{...d,...addition},d.snapshotFingerprint);
   d.snapshotFingerprint=token;
  }
  Object.assign(d,addition);
 });
}
