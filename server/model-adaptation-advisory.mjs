// Offline M3 bridge: model selection over existing disruption advice.
// No scheduler, notification delivery, booking mutation or provider client.
import {isDeepStrictEqual} from 'node:util';
import {assessAdaptation} from './research-adaptation.mjs';
const fail=code=>Object.assign(new Error(code),{code,status:409});
const exact=(o,keys)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
function contextFor(advice){
 const activities=advice.affected.filter(a=>!a.protected&&a.action==='reschedule_review'&&a.alternatives.length).map(a=>({
  activityId:a.activityId,date:a.date,start:a.start,impacts:a.impacts.map(i=>({kind:i.kind,action:i.action})),
  alternatives:a.alternatives.map(x=>({dayId:x.dayId,date:x.date,start:x.start,duration:x.duration}))
 }));
 return {baseRevision:advice.baseRevision,activities,protectedCount:advice.summary.protectedActivities,routeReviewCount:advice.routeReviews.length,reportVerified:false};
}
function select(advice,answer){
 if(answer?.baseRevision!==advice.baseRevision)throw fail('MODEL_ADAPTATION_STALE');
 if(answer.kind==='review_only'&&exact(answer,['kind','baseRevision']))return null;
 if(answer.kind!=='move'||!exact(answer,['kind','baseRevision','activityId','dayId','start']))throw fail('MODEL_ADAPTATION_INVALID');
 const row=advice.affected.find(a=>a.activityId===answer.activityId);
 if(!row||row.protected||row.action!=='reschedule_review')throw fail('MODEL_ADAPTATION_UNSUPPORTED');
 const alternative=row.alternatives.find(x=>x.dayId===answer.dayId&&x.start===answer.start);
 if(!alternative)throw fail('MODEL_ADAPTATION_UNSUPPORTED');
 return {kind:'move',baseRevision:advice.baseRevision,activityId:row.activityId,dayId:alternative.dayId,start:alternative.start};
}
export async function previewModelAdaptation(saved,report,{propose,readCurrent,clock=Date.now}={}){
 if(typeof propose!=='function'||typeof readCurrent!=='function')throw fail('MODEL_ADAPTATION_DISABLED');
 const original=structuredClone(saved),boundReport=structuredClone(report);
 const advice=assessAdaptation(original,boundReport,{now:clock()});
 const context=contextFor(advice);
 if(!context.activities.length)return {status:'model_adaptation_advisory',advice,proposal:null,saved:false,canApprove:false,modelConsulted:false};
 const answer=await propose(context);
 const current=await readCurrent();
 if(!isDeepStrictEqual(current,original))throw fail('MODEL_ADAPTATION_STALE');
 const fresh=assessAdaptation(current,boundReport,{now:clock()});
 // Expiry or passing of the original activity time can invalidate advice.
 if(!isDeepStrictEqual(fresh,advice))throw fail('MODEL_ADAPTATION_STALE');
 const proposal=select(fresh,answer);
 return {status:'model_adaptation_advisory',advice:fresh,proposal,saved:false,canApprove:false,modelConsulted:true,requiresSourceAndWeatherRecheck:true,requiresRouteRecheck:true};
}
