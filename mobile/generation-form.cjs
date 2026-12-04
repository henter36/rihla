const {parseTime,localClock}=require('./trip-presentation.cjs');
const DAY=86400000;
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const str=(s,n)=>typeof s==='string'&&s.trim().length>0&&s.length<=n;
const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);
const interests=['nature','culture','history','art','family','shopping','food','workshops','markets','local_experiences','sport'];
const fail=m=>{throw Error(m)};
function initialForm(fixture,now=Date.now()){
 return {destination:fixture?'مدينة اختبار اصطناعية':'',startDate:new Date(now+2*DAY).toISOString().slice(0,10),endDate:new Date(now+3*DAY).toISOString().slice(0,10),basePlace:fixture?'fixture-base':'',zone:fixture?'Europe/Madrid':'',mode:'walk',start:'09:00',end:'20:00',interests:[],maxDailyActivities:'',minGap:'',fixed:[]};
}
function buildGeneration(f,id,consent,now=Date.now()){
 if(!uuid(id)||consent!==true)fail('يلزم تأكيد طلب التوليد');
 const {destination,startDate,endDate,basePlace,zone,mode}=f;
 if(!str(destination,200)||!str(basePlace,300)||!str(zone,100)||!['walk','transit'].includes(mode))fail('أكمل الوجهة والمبيت والمنطقة الزمنية والوسيلة');
 const current=localClock(zone,now);
 if(!current||!date(startDate)||!date(endDate)||startDate<=current.date||endDate<startDate||Date.parse(endDate)-Date.parse(startDate)>6*DAY)fail('اختر 1–7 أيام مستقبلية وفق توقيت الوجهة');
 const start=parseTime(f.start),end=parseTime(f.end);
 if(start===null||end===null||end-start<120)fail('حدد وقتًا صالحًا لليوم لا يقل عن ساعتين');
 if(!Array.isArray(f.interests)||new Set(f.interests).size!==f.interests.length||f.interests.some(x=>!interests.includes(x)))fail('اهتمامات غير صالحة');
 function limit(v,min,max){if(v==='')return undefined;if(typeof v!=='string'||!/^\d{1,3}$/.test(v)||Number(v)<min||Number(v)>max)fail('راجع الحدود العددية');return Number(v)}
 const maxDailyActivities=limit(f.maxDailyActivities,1,40),minGapMinutes=limit(f.minGap,0,180);
 if(!Array.isArray(f.fixed)||f.fixed.length>20)fail('حد المواعيد 20');
 const fixedAppointments=f.fixed.map(a=>{
  const at=parseTime(a.start),duration=limit(a.duration,1,720);
  if(!date(a.date)||a.date<startDate||a.date>endDate||!str(a.title,200)||!str(a.place,300)||at===null||duration===undefined||at<start||at+duration>end)fail('راجع الموعد الثابت ووقته ومكانه');
  return {date:a.date,title:a.title.trim(),place:a.place.trim(),start:at,duration};
 });
 for(let i=0;i<fixedAppointments.length;i++)for(let j=0;j<i;j++){const a=fixedAppointments[i],b=fixedAppointments[j];if(a.date===b.date&&a.start<b.start+b.duration&&b.start<a.start+a.duration)fail('المواعيد الثابتة متداخلة')}
 return {requestId:id,destination:destination.trim(),startDate,endDate,planning:{basePlace:basePlace.trim(),zone:zone.trim(),mode,start,end},activityPreferences:{interests:[...f.interests],...(maxDailyActivities===undefined?{}:{maxDailyActivities}),...(minGapMinutes===undefined?{}:{minGapMinutes})},fixedAppointments,consent:true};
}
function draftEdit(e,revision){
 if(!Number.isSafeInteger(revision)||!['add','move','remove'].includes(e.kind))fail('تعديل غير صالح');
 if(e.kind==='remove')return {kind:'remove',baseRevision:revision,activityId:e.activityId};
 const start=e.start.trim()?parseTime(e.start):undefined;
 if(start===null)fail('راجع الوقت HH:MM');
 return {kind:e.kind,baseRevision:revision,dayId:e.dayId,...(start===undefined?{}:{start}),...(e.kind==='move'?{activityId:e.activityId}:{title:e.title.trim(),place:e.place.trim()||null,duration:e.duration.trim()?Number(e.duration):null})};
}
function approvalReady(d,r,accepted,now=Date.now()){
 return d?.status==='itinerary_draft'&&d.routeReviewAvailable===true&&r?.canApprove===true&&uuid(r.reviewId)&&accepted===true&&Date.parse(d.expiresAt)>now&&Date.parse(r.expiresAt)>now;
}
module.exports={initialForm,buildGeneration,draftEdit,approvalReady};
