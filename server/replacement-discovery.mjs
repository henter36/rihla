// One focused discovery/review pass for a replacement gap. No itinerary
// mutation, reservation, or provider call with a private lodging/appointment.
import {discover} from './providers.mjs';
import {researchActivities} from './research-plan.mjs';
import {enrichResearch} from './research-enrich.mjs';
import {inspectSources} from './research-source-inspection.mjs';
import {reconcileEvidence} from './research-unified.mjs';
import {discoveryBrief} from './research-discovery-brief.mjs';
import {discoverySourceHints} from './research-source-coverage.mjs';
import {generationVerificationContext} from './generation-source-readiness.mjs';
import {localInstant} from './research-transport.mjs';
const key=(name,place)=>JSON.stringify([name,place].map(s=>String(s).normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()));
const locked=a=>a.fixed||a.completed||a.bookingKey;
const code=e=>typeof e?.code==='string'&&/^[A-Z_]{1,60}$/.test(e.code)?e.code:'FOCUSED_DISCOVERY_FAILED';
export const REPLACEMENT_DISCOVERY_POLICY=Object.freeze({providerRequests:2,candidates:6,sourceRequests:4,notFinancialCap:true});
function publicAnchor(activity,records){
 if(!activity||locked(activity)||activity.provenance==='user_added')return null;
 const r=records.find(c=>c.id===activity.id&&c.name===activity.title&&c.place===activity.place);
 return r?{name:r.name,place:r.place}:null;
}
const hhmm=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
export function replacementSearchTarget({trip,dayId,activityId,records,discoveryInput,now=Date.now(),rest=15,reserve=30}){
 const day=trip.days.find(d=>d.id===dayId),i=day?.activities.findIndex(a=>a.id===activityId);
 if(i==null||i<0||day.activeResume||day.activities.some(a=>a.completed)||Date.parse(localInstant(day.date,day.start,day.zone))<=now)return null;
 const old=day.activities[i];
 if(locked(old)||old.provenance==='user_added')return null;
 const before=day.activities[i-1],after=day.activities[i+1];
 const start=before?before.start+before.duration+rest+reserve:day.start+reserve;
 const end=after?after.start-rest-reserve:day.end-reserve;
 if(end<=start)return null;
 const input={destination:discoveryInput.destination,startDate:day.date,endDate:day.date,preferences:discoveryInput.preferences,activityPreferences:discoveryInput.activityPreferences,planning:{basePlace:'مركز الوجهة',zone:day.zone,mode:day.mode,start:day.start,end:day.end}};
 return {input,gap:{date:day.date,earliest:hhmm(start),latest:hhmm(end),availableMinutes:end-start,preferredVisitMinutes:Math.min(old.duration,end-start),publicAnchors:[publicAnchor(before,records),publicAnchor(after,records)].filter(Boolean)}};
}
function uniqueNewCards(cards,records){
 const ids=new Set(records.map(r=>r.id)),seen=new Set(records.map(r=>key(r.name,r.place))),out=[];
 let n=1;
 for(const c of cards){
  const identity=key(c.name,c.place);
  if(seen.has(identity))continue;
  seen.add(identity);
  while(ids.has('replacement-'+n))n++;
  const id='replacement-'+n++;
  ids.add(id);out.push({...c,id});
  if(out.length>=REPLACEMENT_DISCOVERY_POLICY.candidates)break;
 }
 return out;
}
function requestBody(target,records,registry){
 const {input,gap}=target;
 const {planning,...publicInput}=input;
 return {...publicInput,uncoveredDates:[gap.date],coverageGaps:[{date:gap.date,additionalActivityCount:1,additionalActivityMinutes:gap.preferredVisitMinutes}],excludedNames:[...new Set(records.map(r=>r.name))],replacementGap:gap,discoveryBrief:discoveryBrief(input,{uncoveredDates:[gap.date],cards:records}),...(registry?{sourceDiscoveryPlan:discoverySourceHints(registry,input.destination)}:{})};
}
function completed(records,context,counts){
 return {status:'focused_replacement_reviewed',records,verificationContext:context,...counts,availabilityConfirmed:false,canApprove:false};
}
export async function runFocusedReplacementResearch({target,records,hosts,registry,env=process.env,fetcher=fetch,clock=Date.now},{discoverer=discover,extract=researchActivities,enrich=enrichResearch,inspect=inspectSources,reconcile=reconcileEvidence}={}){
 const counts={providerRequests:0,sourceRequests:0};
 if(!target||!Array.isArray(records)||!(hosts instanceof Set)||!hosts.size)return {status:'focused_replacement_unavailable',reason:'FOCUSED_TARGET_OR_HOSTS_REQUIRED',records:[],...counts,canApprove:false};
 try{
  counts.providerRequests++;
  const report=await discoverer(requestBody(target,records,registry),{env,fetcher,profile:'supplement'});
  const extracted=await extract(target.input,{env,fetcher,reuseReport:report,localOnly:true});
  const cards=uniqueNewCards(extracted.cards,records);
  if(!cards.length)return completed([],null,counts);
  counts.providerRequests++;
  const reviewed=await enrich(target.input,{cards},{env,fetcher,discoverer,allowSupplement:false});
  if(reviewed.errors?.length)return {status:'focused_replacement_unavailable',reason:'FOCUSED_REVIEW_FAILED',records:[],...counts,canApprove:false};
  const at=clock(),saved={input:target.input,at,result:{...reviewed,supplementalCandidates:[]},...(registry?{sourceRegistry:registry}:{})};
  const inspection=await inspect(saved,{hosts,maxPages:REPLACEMENT_DISCOVERY_POLICY.sourceRequests});
  counts.sourceRequests=inspection.sourceRequests;
  const result=reconcile(saved,inspection);
  const expected=new Map(cards.map(c=>[c.id,c]));
  const candidates=result.activities.filter(r=>expected.get(r.id)?.name===r.name&&expected.get(r.id)?.place===r.place);
  const context=generationVerificationContext({input:target.input,sourceRegistry:registry,hosts:[...hosts],stages:{inspect_supplement:{value:inspection}}});
  return completed(candidates,context,counts);
 }catch(e){
  return {status:'focused_replacement_unavailable',reason:code(e),records:[],...counts,canApprove:false};
 }
}
