// Shared mobile contract for user-reported booking observations.
const {parseTime}=require('./trip-presentation.cjs');
const TYPES={flight:'طيران',hotel:'فندق',car_rental:'سيارة مستأجرة',train:'قطار',bus:'حافلة',restaurant:'مطعم',activity:'فعالية',other:'أخرى'};
const fail=m=>{throw Error(m)};
const text=(x,n)=>typeof x==='string'&&x.trim().length>0&&x.length<=n&&!/[\x00-\x1f\x7f]/.test(x);
const time=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
function newBooking(dayId){return {action:'add',provider:'',reference:'',serviceRef:'',serviceType:'activity',sourceRef:'',dayId,title:'',place:'',start:'',duration:'30',linkActivityId:null}}
function existingBooking(model,booking,service,action){
 if(!['update','cancel'].includes(action)||service.status!=='imported_confirmation'||!service.serviceRef||!Object.hasOwn(TYPES,service.serviceType))fail('لا يمكن تعديل هذه الخدمة قبل مطابقة مرجعها');
 const d=model.days.find(d=>d.id===service.dayId),a=d?.items.find(a=>a.activityId===service.activityId&&a.kind==='booking');
 if(!a||a.completed||d.activeResume)fail('لا يمكن تعديل خدمة مكتملة أو يوم جارٍ إعادة تخطيطه');
 return {...newBooking(d.id),action,provider:booking.provider,reference:booking.reference,serviceRef:service.serviceRef,serviceType:service.serviceType,title:a.title,place:a.place,start:time(a.start),duration:String(a.duration)};
}
function matchingVisits(model,f){
 if(f.action!=='add')return [];
 const start=parseTime(f.start),duration=Number(f.duration);
 return (model.days.find(d=>d.id===f.dayId)?.items??[]).filter(a=>a.kind==='activity'&&!a.completed&&a.title===f.title.trim()&&a.place===f.place.trim()&&a.start===start&&a.duration===duration);
}
function bookingRequest(model,f){
 if(!Number.isSafeInteger(model?.revision)||!['add','update','cancel'].includes(f.action)||!text(f.provider,120)||!text(f.reference,160)||!text(f.serviceRef,160)||!Object.hasOwn(TYPES,f.serviceType)||!text(f.sourceRef,250))fail('أكمل المزود ومرجع التأكيد ومرجع الخدمة ومصدر التغيير');
 const r={baseRevision:model.revision,provider:f.provider.trim(),reference:f.reference.trim(),serviceRef:f.serviceRef.trim(),serviceType:f.serviceType,status:f.action==='cancel'?'cancelled':'confirmed',sourceRef:f.sourceRef.trim()};
 if(f.action==='cancel')return r;
 const d=model.days.find(d=>d.id===f.dayId),start=parseTime(f.start),duration=Number(f.duration);
 if(!d||!text(f.title,200)||!text(f.place,300)||start===null||!/^\d{1,4}$/.test(f.duration)||!Number.isInteger(duration)||duration<1||start+duration>1440)fail('راجع اليوم والمكان والتوقيت والمدة');
 const matches=matchingVisits(model,f);
 if(matches.length&&!matches.some(a=>a.activityId===f.linkActivityId))fail('اختر النشاط المطابق صراحة قبل المتابعة');
 if(f.linkActivityId&&!matches.some(a=>a.activityId===f.linkActivityId))fail('تغيرت مطابقة النشاط؛ اختره مجددًا');
 return {...r,dayId:d.id,title:f.title.trim(),place:f.place.trim(),start,duration,...(f.linkActivityId?{linkActivityId:f.linkActivityId}:{})};
}
function bookingAcceptance(model,preview){
 if(preview?.status!=='booking_change_preview'||preview.canAccept!==true||preview.saved!==false||preview.providerMutation!==false||preview.proposal?.baseRevision!==model.revision||preview.proposal?.next?.id!==model.id||typeof preview.previewId!=='string'||!/^[a-f0-9-]{36}$/.test(preview.previewId))fail('المعاينة غير صالحة أو تغيرت الرحلة؛ أعد المعاينة');
 return {previewId:preview.previewId,baseRevision:model.revision,acceptChange:true};
}
module.exports={TYPES,newBooking,existingBooking,matchingVisits,bookingRequest,bookingAcceptance};
