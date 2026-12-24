const {generalJourney}=require('./whole-journey.cjs');
const {matchesTrip}=require('./program-refresh.cjs');
const {flexibleVisit}=require('./visit-window.cjs');

function matchesPreview(model,command,preview){
  if(preview?.status!=='visit_edit_preview'||preview.bookingExecuted!==false)return false;
  if(!matchesTrip(model,command.tripId)||model.revision!==command.baseRevision||!model.journey)return false;
  if(!Number.isSafeInteger(command.proposedStart)||command.proposedStart<0||command.proposedStart>=1440)return false;
  return ['tripId','activityId','baseRevision','proposedStart'].every(key=>command[key]===preview[key])&&
    typeof preview.previewFingerprint==='string'&&/^[a-f0-9]{64}$/.test(preview.previewFingerprint);
}

function reviewedLeg(leg,change,unchangedOnly){
  if(!leg||!change?.before||!change.after||leg.mode!==change.mode||leg.durationMinutes!==change.durationMinutes)return false;
  if(leg.departAt!==change.before.departAt||leg.arriveAt!==change.before.arriveAt)return false;
  const {departAt,arriveAt}=change.after;
  if(unchangedOnly)return change.changed===false&&leg.departAt===departAt&&leg.arriveAt===arriveAt;
  if(Date.parse(arriveAt)-Date.parse(departAt)!==leg.durationMinutes*60000)return false;
  if(change.changed!==(leg.departAt!==departAt||leg.arriveAt!==arriveAt))return false;
  leg.departAt=departAt;
  leg.arriveAt=arriveAt;
  return true;
}

function reviewedChange(model,command,preview){
  if(!matchesPreview(model,command,preview))return null;
  const {activityId,proposedStart,tripId,baseRevision}=command;
  const {impact,previewFingerprint}=preview;
  const journey=structuredClone(model.journey);
  const day=journey.referencePlan.days.find(row=>row.id===impact?.dayId);
  const visit=flexibleVisit(day,activityId);
  if(!visit||visit.start!==impact.previousStart||visit.start===proposedStart)return null;
  const general=generalJourney(journey);
  const unknownGap=general&&impact.gapMinutes===null&&day.legs.some(l=>l.fromId===activityId&&l.departAt===null);
  if(!unknownGap&&(!Number.isInteger(impact.gapMinutes)||impact.gapMinutes<0))return null;
  if(impact.proposedStart!==proposedStart||impact.proposedEnd!==proposedStart+visit.durationMinutes)return null;
  const legs=day.legs.filter(leg=>leg.fromId===activityId||leg.toId===activityId);
  if(legs.length!==2||!Array.isArray(impact.legs)||impact.legs.length!==2)return null;
  if(!legs.every(leg=>reviewedLeg(leg,impact.legs.find(item=>item?.id===leg.id),general)))return null;
  visit.start=proposedStart;
  return {tripId,revision:baseRevision+1,journey,approval:{baseRevision,activityId,proposedStart,previewFingerprint}};
}

// Only a read capability is passed in, including when the approval response was lost.
async function readChange(readModel,change){
  const {tripId,revision,journey}=change;
  const saved=await readModel(tripId);
  return matchesTrip(saved,tripId,null,revision,journey)?saved:null;
}
// Preview did not write the trip. Explain the HTTP refusal separately from transport loss.
function visitPreviewError(error){
  if(error?.status===400){
    return error.code==='REFERENCE_WHOLE_INPUT_INVALID'
      ?'تعذّر التحقق من بيانات الطلب الأصلي اللازمة للتعديل. بقي البرنامج كما هو.'
      :'تعذّر قبول طلب المعاينة. أعد فتح الرحلة من «رحلاتي».';
  }
  if(error?.status===401)return 'انتهت جلسة الاتصال أو تعذّر التحقق منها. أعد الاتصال ثم افتح الرحلة.';
  if(error?.status===403||error?.status===404)return 'تعذّر فتح هذه الرحلة للتعديل. ارجع إلى «رحلاتي».';
  if(error?.status===422&&error.code==='REFERENCE_EDIT_TRANSPORT_REVIEW'){
    return 'يحتاج الانتقال المرتبط بهذه الزيارة إلى مراجعة قبل تغيير وقتها. بقي الموعد كما هو. يمكنك اختيار زيارة مرنة أخرى.';
  }
  if(error?.status===422)return 'يتعذر اعتماد هذا الوقت مع مواعيد اليوم وانتقالاته. اختر وقتًا آخر.';
  if(error?.status===409)return 'تغيّر البرنامج أو تعذّر التحقق من نسخته. أعد فتح الرحلة من «رحلاتي».';
  if(error?.offline===true||error?.status===0)return 'تعذّرت معاينة التعديل. تحقق من الاتصال.';
  if(error?.status>=500)return 'تعذّر على الخادم إكمال المعاينة. حاول لاحقًا.';
  return 'تعذّر التحقق من معاينة التعديل. لم يُحفظ أي تغيير.';
}
module.exports={reviewedChange,readChange,visitPreviewError};

function editApi(call){
  const root=id=>'/trips/'+encodeURIComponent(id);
  const read=id=>call('GET',root(id)+'/model');
  const submitted=new Set();
  async function preview(model,activityId,proposedStart){
    const body={baseRevision:model.revision,activityId,proposedStart};
    const result=await call('POST',root(model.id)+'/reference-visit-edit/preview',body);
    const change=reviewedChange(model,{tripId:model.id,...body},result);
    if(!change)throw new Error('تعذر التحقق من المعاينة.');
    return {...change,impact:result.impact};
  }
  async function save(change){
    if(!submitted.has(change.approval.previewFingerprint)){
      submitted.add(change.approval.previewFingerprint);
      try{
        await call('POST',root(change.tripId)+'/reference-visit-edit/approve',change.approval);
      }catch(error){
        if([401,403,404,409,422].includes(error?.status))throw error;
      }
    }
    return readChange(read,change);
  }
  return {preview,save};
}
module.exports.editApi=editApi;
