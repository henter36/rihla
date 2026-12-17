const root='/reference-partial-fixture/removals/';
const key=id=>'rihla.partial.removal.'+id;
const matches=(value,expected)=>Object.entries(expected).every(([k,v])=>value?.[k]===v);
function same(a,b){
 if(a===b)return true;
 if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
 const keys=Object.keys(a);
 return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&same(a[k],b[k]));
}
const isId=id=>typeof id==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);
function canEdit(model,visit){
 return model?.referencePlan?.version===3&&model.referencePlan.readiness==='draft'&&
  Number.isSafeInteger(model.revision)&&isId(model.id)&&visit?.protectedActivityId===null&&
  ['place','event'].includes(visit?.kind);
}
function previewValid(value,input,plan){
 const day=plan.days.find(d=>d.id===input.dayId);
 const i=day?.visits.findIndex(v=>v.id===input.visitId)??-1;
 if(i<0||!same(day,value?.before)||!matches(value,{...input,bookingExecuted:false,readiness:'draft'}))return false;
 if(!isId(value.previewId)||!Number.isFinite(Date.parse(value.expiresAt)))return false;
 const legs=[...day.legs],visits=[...day.visits],gap=value.after?.legs?.[i];
 if(!matches(gap,{fromId:legs[i].fromId,toId:legs[i+1].toId,status:'unverified',durationMinutes:null,mode:null,departAt:null,arriveAt:null}))return false;
 visits.splice(i,1);
 const removed=legs.splice(i,2,gap);
 const count=items=>items.filter(l=>l.status==='unverified').length;
 const n=count(plan.days.flatMap(d=>d.legs));
 return value.unverifiedBefore===n&&value.unverifiedAfter===n-count(removed)+1&&
  same(value.after,{...day,visits,legs,transitionStatus:'unverified'});
}
function confirmed(result,request){
 const yes=request.decision==='approve';
 return matches(result,{...request,bookingExecuted:false,readiness:'draft',
  outcome:yes?'saved':'declined',revision:request.baseRevision+Number(yes)});
}
function validDecision(item,id){
 if(item?.tripId!==id||item.action!=='remove'||!['approve','reject'].includes(item.decision))return false;
 if(!isId(item.decisionId)||!isId(item.previewId)||!Number.isSafeInteger(item.baseRevision)||item.baseRevision<1)return false;
 return [item.dayId,item.visitId].every(v=>typeof v==='string'&&v.trim().length>0);
}
// null means absent. undefined means inaccessible and must block writes.
function pending(id){
 let raw;
 try{raw=globalThis.sessionStorage.getItem(key(id))}catch{return undefined}
 if(raw===null)return null;
 let item;
 try{item=JSON.parse(raw)}catch{return {corrupt:true,raw}}
 if(!validDecision(item,id))return {corrupt:true,raw};
 const {tripId,dayId,visitId,action,baseRevision,previewId,decisionId,decision}=item;
 return {tripId,dayId,visitId,action,baseRevision,previewId,decisionId,decision};
}
function discardBroken(id,previous){
 const latest=pending(id);
 if(!previous?.corrupt||!latest?.corrupt||previous.raw!==latest.raw)return false;
 try{
  globalThis.sessionStorage.removeItem(key(id));
  return pending(id)===null;
 }catch{return false}
}
function remember(request){
 const id=request.tripId;
 if(!validDecision(request,id)||pending(id)!==null)return false;
 try{
  globalThis.sessionStorage.setItem(key(id),JSON.stringify(request));
  return same(pending(id),request);
 }catch{return false}
}
function forget(request){
 if(pending(request.tripId)?.decisionId===request.decisionId)globalThis.sessionStorage.removeItem(key(request.tripId));
}
module.exports={root,canEdit,previewValid,confirmed,pending,remember,forget,discardBroken};
