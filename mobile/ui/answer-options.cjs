// The operator owns the projection and pricing. The browser only displays its breakdown.
const reasons={
 TRAVEL_PRICE_SCOPE_UNKNOWN:'سعر السفر غير محسوم النطاق ولا يدخل في المجموع',
 PRICE_UNKNOWN:'أسعار غير محسومة',UNIT_UNKNOWN:'لم يتضح ما يغطيه السعر',NIGHTS_UNKNOWN:'عدد الليالي غير محدد',
 ROOM_COUNT_UNKNOWN:'عدد الغرف غير مؤكد',TRAVELER_COUNT_UNKNOWN:'عدد المسافرين غير محدد',
 CHILD_PRICE_UNKNOWN:'سعر الأطفال غير محدد',OPTION_UNKNOWN:'خيارات لم تحدد بعد',
 TRANSPORT_NOT_TOTALLED:'التنقل المحلي خارج المجموع'
};
const labels={one_room_reference:'غرفة واحدة للمقارنة فقط · ليالٍ',all_travelers:'المسافرون',adults_only:'البالغون',explicit_total:'للمجموعة'};
// Older operators can include a combined booking once for each direction.
const generic=new Set(['total','per group','group','per booking','per party','إجمالي','المجموعة','للمجموعة']);
function ambiguous(summary,view){
 const segments=[view.outbound,...view.intercity,view.return].filter(Boolean);
 if(segments.length<2)return false;
 const ids=new Set(segments.flatMap(s=>[s.recommended,...s.alternatives]).filter(Boolean).map(o=>o.id));
 return summary.selected.some(row=>ids.has(row.id)&&row.basis==='explicit_total'&&generic.has(row.unit.trim().toLowerCase()));
}
function subtotal(summary){
 const notes=summary.missing.map(item=>reasons[item.reason]??'بند يحتاج مراجعة');
 if(summary.notIncluded.includes('local_transport'))notes.push(reasons.TRANSPORT_NOT_TOTALLED);
 if(summary.notIncluded.includes('unlisted_costs'))notes.push('لا يشمل مصاريف غير مدرجة');
 return [...new Set(notes)].join('، ');
}
function estimate(summary,id){
 const row=summary.options.find(item=>item.id===id);
 if(!row?.observedAt||!Number.isFinite(row.amount)||!labels[row.basis])return null;
 return [labels[row.basis],row.quantity,row.amount+' '+row.currency].join(' · ');
}
function selected(view,command){
 const groups=command.kind==='select_lodging'?view.lodging:[view.outbound,...view.intercity,view.return];
 return groups.find(group=>group?.id===command.targetId)?.selectedOptionId;
}
function check(ok){if(!ok)throw new Error('Unverified option')}
const route='/general/trips/edit-';
function optionApi(post,read,equal,verify=checkRead=>checkRead()){
 async function preview(model,kind,targetId,optionId){
  const command={tripId:model.id,baseRevision:model.revision,kind,targetId,optionId};
  const result=await post(route+'preview',command);
  check(result.status==='option_edit_preview'&&result.bookingExecuted===false&&result.previewFingerprint&&
   Object.keys(command).every(key=>result[key]===command[key])&&result.previousOptionId===selected(model.view,command)&&
   result.review.conflicts.length===0&&result.costSummary?.scope==='selected_listed_items_only');
  return {command,result};
 }
 async function approve(pending){
  const {command,result}=pending;
  try{
   await post(route+'approve',{command,previewFingerprint:result.previewFingerprint});
  }catch(error){if(!error.unverifiedReceipt)throw error}
  return verify(()=>verifySaved(pending));
 }
 async function verifySaved({command,result}){
  const saved=await read({id:command.tripId,revision:command.baseRevision+1});
  check(selected(saved.view,command)===command.optionId&&equal(saved.view.costSummary,result.costSummary)&&equal(saved.review,result.review));
  return saved;
 }
 return {preview,approve};
}
// Match the projection's explicit timestamps. Date.parse alone rolls invalid dates forward.
const explicitTime=/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/;
function instant(value){
 if(typeof value!=='string'||!explicitTime.test(value))return Number.NaN;
 const date=value.slice(0,10);
 const localDay=new Date(date);
 if(!Number.isFinite(localDay.getTime())||localDay.toISOString().slice(0,10)!==date)return Number.NaN;
 return Date.parse(value);
}
function minutesBetween(option){
 return (instant(option.arrival)-instant(option.departure))/60000;
}
function elapsed(option){
 if(option.durationMinutes!=null)return option.durationMinutes;
 const minutes=minutesBetween(option);
 return Number.isInteger(minutes)&&minutes>0?minutes:null;
}
function hasTimingGap(warnings,id,code){
 return !!warnings?.some(f=>f.id===id&&f.code===code);
}
function travelTimingGap(segment,option,warnings){
 // Unselected alternatives do not have their own projection findings.
 if(!Number.isFinite(minutesBetween(option)))return true;
 return segment.selectedOptionId===option.id&&hasTimingGap(warnings,segment.id,'TRAVEL_TIMING_UNRESOLVED');
}
module.exports={optionApi,subtotal,estimate,elapsed,ambiguous,hasTimingGap,travelTimingGap};
