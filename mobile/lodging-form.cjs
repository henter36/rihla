// Form for the entire sequence of planned overnight stays.
const {parseTime}=require('./trip-presentation.cjs');
const time=n=>n==null?'':String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
const fail=m=>{throw Error(m)};
const blank=(id,checkInDate,checkOutDate)=>({id,name:'',place:'',checkInDate,checkOutDate,checkInTime:'',checkOutTime:''});
function lodgingForm(model){
 if(model.days.length<2)return [];
 if(model.lodgingPlan)return model.lodgingPlan.stays.map(({checkInMinute,checkOutMinute,...s})=>({...s,checkInTime:time(checkInMinute),checkOutTime:time(checkOutMinute)}));
 return [blank('stay-1',model.days[0].date,model.days.at(-1).date)];
}
function splitStay(model,stays,index,date){
 const s=stays[index];if(!s||!model.days.some(d=>d.date===date)||date<=s.checkInDate||date>=s.checkOutDate)fail('اختر ليلة داخل فترة الإقامة');
 let n=1;while(stays.some(x=>x.id==='stay-'+n))n++;
 return [...stays.slice(0,index),{...s,checkOutDate:date,checkOutTime:''},blank('stay-'+n,date,s.checkOutDate),...stays.slice(index+1)];
}
function mergeStay(stays,index){
 if(index<0||index>=stays.length-1)fail('لا توجد إقامة تالية');
 return [...stays.slice(0,index),{...stays[index],checkOutDate:stays[index+1].checkOutDate,checkOutTime:''},...stays.slice(index+2)];
}
function lodgingRequest(model,stays){
 if(!Number.isSafeInteger(model.revision)||!Array.isArray(stays)||!stays.length)fail('حدد خطة المبيت');
 let date=model.days[0]?.date;
 const result=stays.map(s=>{
  if(s.checkInDate!==date||s.checkOutDate<=s.checkInDate||!model.days.some(d=>d.date===s.checkOutDate)||!s.name.trim()||!s.place.trim())fail('أكمل الإقامات المتتابعة دون فجوات');
  date=s.checkOutDate;
  const checkInMinute=s.checkInTime.trim()?parseTime(s.checkInTime):null,checkOutMinute=s.checkOutTime.trim()?parseTime(s.checkOutTime):null;
  if(s.checkInTime.trim()&&checkInMinute===null||s.checkOutTime.trim()&&checkOutMinute===null||checkInMinute>1425||checkOutMinute>1425)fail('وقت الدخول والخروج HH:MM؛ مدة مخططة 15 دقيقة');
  return {id:s.id,name:s.name.trim(),place:s.place.trim(),checkInDate:s.checkInDate,checkOutDate:s.checkOutDate,checkInMinute,checkOutMinute};
 });
 if(date!==model.days.at(-1).date)fail('حدد مبيت جميع الليالي');
 return {baseRevision:model.revision,stays:result};
}
function lodgingAcceptance(model,preview){
 if(preview?.status!=='lodging_plan_preview'||preview.canAccept!==true||preview.saved!==false||preview.providerMutation!==false||preview.proposal?.baseRevision!==model.revision||preview.proposal?.next?.id!==model.id||typeof preview.previewId!=='string'||!/^[a-f0-9-]{36}$/.test(preview.previewId))fail('أعد المعاينة قبل القبول');
 return {previewId:preview.previewId,baseRevision:model.revision,acceptChange:true};
}
module.exports={lodgingForm,splitStay,mergeStay,lodgingRequest,lodgingAcceptance};
