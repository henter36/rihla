// Read-only summary of a private conversion result. Slot IDs are local to
// each projection. Never pair visits by title, day position or slot ID.
const {copy}=require('./answer-copy.cjs');
const {localText,modeLabel,explain}=require('./traveler-answer.cjs');
const clean=value=>typeof value==='string'?copy(value).text:'';
const join=(...values)=>values.filter(Boolean).join(' · ');
const time=value=>clean(localText(value))||'غير محدد';
const range=(start,end)=>time(start)+' — '+time(end);

function journey(segment,option){
 if(!segment)return 'غير محدد';
 const route=join(clean(segment.from?.city),clean(segment.to?.city));
 if(!option)return join(route,'خيار السفر غير محدد');
 return join(route,modeLabel(option.mode),clean(option.carrier),clean(option.serviceNumber),
  range(option.departure,option.arrival));
}
function stay(group,option){
 return join(clean(group.city),range(group.checkIn,group.checkOut),
  clean(option?.name)||'خيار المبيت غير محدد',option&&('الغرفة · '+(clean(option.room)||'غير محددة')));
}
function lodging(group){
 // The prior plan omits IDs but carries the actual selected option.
 const selected=group.selectedOptionId?group.options.find(o=>o.id===group.selectedOptionId):group.selectedOption;
 return stay(group,selected);
}
function entryLine(entry){
 const mode=entry.kind==='transport'?modeLabel(entry.mode):null;
 return join(range(entry.start,entry.end),clean(entry.title),mode,clean(entry.place?.name));
}
function daySummary(day){
 return {date:time(day.date),city:clean(day.city),overnight:clean(day.overnightCity)||'غير محدد',
  entries:day.schedule.map(entry=>entryLine(entry)),empty:day.schedule.length===0};
}
function planSummary(view){
 return {period:range(view.period?.startDate,view.period?.endDate),
  outbound:journey(view.outbound,view.outbound?.selectedOption),
  intercity:view.intercity.map(item=>journey(item,item.selectedOption)),
  return:journey(view.return,view.return?.selectedOption),
  lodging:view.lodging.map(group=>lodging(group)),days:view.days.map(day=>daySummary(day)),
  question:clean(view.question),unresolved:view.unresolved.map(text=>clean(text))};
}

const editLabels=new Map([
 ['select_lodging','اختيار المبيت'],['select_travel','اختيار السفر'],
 ['move_activity','تغيير الوقت'],['replace_activity','استبدال الزيارة'],['remove_activity','حذف الزيارة']
]);
function editValue(kind,value){
 if(!value)return null;
 if(kind==='select_lodging')return stay(value,value.option);
 if(kind==='select_travel')return journey(value,value.option);
 return value.entry?join(time(value.date),clean(value.city),entryLine(value.entry)):null;
}
function priorEdit({kind,before,after}){
 return {label:editLabels.get(kind)||'تعديل سابق',before:editValue(kind,before),after:editValue(kind,after)};
}
function available(view){
 return view&&[view.days,view.lodging,view.intercity,view.unresolved].every(items=>Array.isArray(items))&&
  view.days.every(day=>Array.isArray(day?.schedule));
}
function matches(result,trip,requestId){
 const source=result?.source;
 if(!source||!trip)return false;
 return Boolean(requestId&&trip.id&&trip.requestId&&Number.isSafeInteger(trip.revision)&&
  result.requestId===requestId&&source.tripId===trip.id&&source.requestId===trip.requestId&&
  source.baseRevision===trip.revision);
}
function dateComparison(result,trip,requestId){
 // requestId must be the canonical conversion request, not an alias.
 if(!matches(result,trip,requestId))return {status:'mismatch',message:'تعذر مطابقة المقارنة مع النسخة المحفوظة.'};
 const {previous,proposed,review,acceptedEdits}=result;
 if(result.status!=='date_conversion_projected'||!available(previous)||!available(proposed)||
  ![review?.conflicts,review?.unresolved,acceptedEdits].every(items=>Array.isArray(items))){
  return {status:'unavailable',message:'المقارنة غير متاحة. يمكنك الرجوع إلى البرنامج المحفوظ.'};
 }
 const describe=finding=>clean(explain(proposed,finding));
 return {status:'comparison',saved:planSummary(previous),suggested:planSummary(proposed),
  priorEdits:acceptedEdits.map(edit=>priorEdit(edit)),conflicts:review.conflicts.map(finding=>describe(finding)),
  warnings:review.unresolved.map(finding=>describe(finding))};
}
module.exports={dateComparison};
