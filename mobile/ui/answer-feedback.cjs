const {hours,minutes}=require('./format.cjs');
const {travelConflicts}=require('./travel-conflicts.cjs');
const {copy}=require('./answer-copy.cjs');

function durationLabel(value,mode){
 if(value==null)return 'المدة غير محددة';
 if(mode!=='طيران'||!Number.isInteger(value)||value<60)return value+' دقيقة';
 const remainder=value%60;
 return hours(Math.floor(value/60))+(remainder?' و'+minutes(remainder):'');
}

// The host decides whether to reject a preview. Only describe a visible
// overlap for two complete local ranges on the same day.
const clock=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
const localRange=e=>e!=null&&clock.test(e.start)&&clock.test(e.end)&&e.start<e.end;
function overlapLabel(view,id,optionId){
 const day=view?.days.find(d=>d.schedule.some(e=>e.id===id));
 const idea=day?.optionalIdeas.find(o=>o.id===optionId);
 if(!localRange(idea))return null;
 const other=day.schedule.find(e=>e.id!==id&&localRange(e)&&e.start<idea.end&&idea.start<e.end);
 if(!other)return null;
 const name=copy(other.title||'').text||'فقرة في البرنامج';
 return 'يتداخل وقت البديل مع «'+name+'» من '+other.start+' إلى '+other.end+'.';
}
function visitLabel(entry,index){
 const name=copy(entry.title||'').text;
 if(!name)return null;
 const time=localRange(entry)?' من '+entry.start+' إلى '+entry.end:'';
 return '«'+name+'» في اليوم '+(index+1)+time;
}
function affectedVisits(view,findings){
 const ids=new Set(travelConflicts(findings).map(item=>item.id));
 if(!ids.size||!view)return [];
 return view.days.flatMap((day,index)=>day.schedule
  .filter(entry=>entry.kind==='activity'&&ids.has(entry.id))
  .map(entry=>visitLabel(entry,index)).filter(Boolean));
}
function windowMessage(kind,view,id,optionId,findings){
 if(kind==='replace_activity')return overlapLabel(view,id,optionId)||'وقت البديل لا يتوافق مع مواعيد البرنامج أو التنقلات.';
 if(kind==='remove_activity')return 'يؤدي حذف الزيارة إلى تعارض في الجدول.';
 if(kind==='select_lodging')return 'تواريخ المبيت لا تتوافق مع البرنامج.';
 const visits=affectedVisits(view,findings);
 if(visits.length)return 'يتعارض وقت السفر مع '+visits.join('، و')+'.';
 return 'يتعارض وقت السفر مع جدول الرحلة.';
}
function previewMessage(error,kind,view,id,optionId){
 switch(error.editReason){
 case 'REFERENCE_EDIT_WINDOW_CONFLICT':return windowMessage(kind,view,id,optionId,error.conflicts)+' لم يتغيّر البرنامج.';
 case 'REFERENCE_EDIT_PROTECTED':return 'هذا الموعد محمي من التعديل. اختر زيارة مرنة.';
 case 'REFERENCE_EDIT_STALE':return 'تغيّرت الرحلة منذ فتحها. افتح أحدث نسخة من رحلاتي.';
 case 'REFERENCE_EDIT_INVALID':return 'هذا التعديل غير متاح لهذه الرحلة. راجع الخيارات الحالية.';
 default:return 'تعذّرت معاينة التعديل. لم يتغيّر البرنامج.';
 }
}
module.exports={durationLabel,previewMessage};
