const {fullDate}=require('./format.cjs');
// Keep review metadata outside journey. Save and edit readback compare the
// original journey including all model details, independent of its lifecycle.
const {sameJson}=require('./program-refresh.cjs');
const reasons={
 LEG_MISSING:'انتقال ناقص',
 LEG_ADJACENCY_REVIEW:'تسلسل التنقلات يحتاج مراجعة',
 GENERAL_DAY_BINDING_CONFLICT:'ارتباط اليوم بالمحطة أو المبيت يحتاج مراجعة',
 GENERAL_VISIT_TRANSPORT_CONFLICT:'توقيت الزيارة يتعارض مع التنقل',
 GENERAL_ID_CONFLICT:'تعذر تمييز بعض عناصر البرنامج بأمان'
};
function readiness(review,stage){
 if(!review||!Object.hasOwn(review,'canSaveDraft'))return null;
 const {approvalBlockers,draftBlockers}=review;
 const complete=Array.isArray(approvalBlockers)&&Array.isArray(draftBlockers);
 const canSaveDraft=complete&&review.canSaveDraft===true&&!draftBlockers.length;
 const canApprove=canSaveDraft&&review.canApprove===true&&!approvalBlockers.length;
 return {stage,canSaveDraft,canApprove,blockers:complete?approvalBlockers:[]};
}
function concerns(state,days){
 const messages=new Set();
 for(const {code,dayId,subjectId} of state.blockers){
  const day=days.find(d=>d.id===(dayId??subjectId)||[...d.visits,...d.legs].some(v=>v.id===subjectId));
  const label=reasons[code]??'تفصيل يحتاج مراجعة قبل الاعتماد';
  messages.add(day?fullDate(day.date)+' · '+label:label);
 }
 return [...messages];
}
function canPromote(model){
 return model?.decision?.stage==='draft'&&model.decision.canApprove===true&&
  model.decision.canSaveDraft===true&&model.decision.blockers.length===0&&Number.isSafeInteger(model.revision)&&model.revision>=2;
}
async function promote(source,model){
 if(!canPromote(model))return null;
 const path='/trips/'+encodeURIComponent(model.id);
 try{
  await source.post(path+'/approve-draft',{baseRevision:model.revision});
 }catch(error){
  if(!error.unverifiedReceipt)throw error;
 }
 const next=await source.get(path+'/model');
 if(next?.id!==model.id||next.requestId!==model.requestId||next.revision!==model.revision+1||
  next.decision?.stage!=='conditional'||next.decision.canApprove!==true||!sameJson(model.journey,next.journey))return null;
 return next;
}
module.exports={readiness,concerns,canPromote,promote};
