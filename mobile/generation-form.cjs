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
function journeyFixtureForm(now=Date.now()){
 const f=initialForm(true,now);
 return {...f,destination:'اختبار رحلة متكاملة',endDate:new Date(now+4*DAY).toISOString().slice(0,10),interests:['nature'],maxDailyActivities:'2',fixed:[{date:f.startDate,title:'موعد اختبار ثابت',place:'fixture-fixed',start:'14:00',duration:'30'}]};
}
function buildGeneration(f,id,consent,now=Date.now()){
 requireConsent(consent);
 return {...generationFields(f,id,now,false),consent:true};
}
// ReferenceGenerationInputV2Proposed. Only a whole-journey adapter may consume this.
function buildWholeGeneration(f,id,consent,now=Date.now()){
 if(!str(f.origin,200)||Array.from(f.origin).some(ch=>ch.codePointAt(0)<32||ch.codePointAt(0)===127))fail('حدّد مدينة المغادرة للبحث عن الطيران.');
 requireConsent(consent);
 return {...wholeFields(f,id,now),origin:f.origin.trim(),consent:true};
}
function wholeFields(f,id,now,openDestination=false){
 const body=generationFields(f,id,now,true,openDestination);
 const {mode,start,end,basePlace}=body.planning;
 // No city inferred from a multi-stop destination, and no UI defaults attributed to the traveler.
 const planning={};
 if(body.fixedAppointments.length&&f.appointmentZone)planning.zone=f.appointmentZone;
 if(basePlace)planning.basePlace=basePlace;
 if(mode)planning.mobility={kind:'prefer',modes:[mode]};
 if(f.selectedHours?.start||f.start!=='09:00')planning.start=start;
 if(f.selectedHours?.end||f.end!=='20:00')planning.end=end;
 return {...body,planning};
}
// Only a preview can omit departure and consent. No dispatch uses this builder.
function previewFields(f,id,now,preferences){
 const openDestination=!f.destination?.trim()&&Boolean(preferences?.trim());
 const body=wholeFields(f,id,now,openDestination);
 if(openDestination)delete body.destination;
 if(f.origin?.trim())body.origin=f.origin.trim();
 return body;
}
function checkOverlap(rows){
 for(const [i,a] of rows.entries()){
  if(rows.slice(0,i).some(b=>a.date===b.date&&a.start<b.start+b.duration&&b.start<a.start+a.duration))fail('المواعيد الثابتة متداخلة');
 }
}
function validateContext({destination,basePlace,zone,mode},whole,openDestination){
 if(whole){
  if(!openDestination&&!str(destination,200))fail('أدخل الوجهة.');
  if(basePlace!==undefined&&!str(basePlace,300))fail('راجع نقطة البداية.');
  if(mode!==undefined&&!['walk','transit'].includes(mode))fail('راجع وسيلة التنقل.');
  return;
 }
 const validPoint=str(basePlace,300);
 if(!str(destination,200)||!validPoint||!str(zone,100)||!['walk','transit'].includes(mode))fail('أكمل الوجهة ونقطة بداية اليوم والمنطقة الزمنية ووسيلة التنقل');
}
function requireConsent(consent){
 if(consent!==true)fail('يلزم تأكيد طلب التوليد');
}
function generationFields(f,id,now,whole,openDestination=false){
 if(!uuid(id))fail('يلزم تأكيد طلب التوليد');
 const {destination,startDate,endDate,basePlace,zone,mode}=f;
 validateContext(f,whole,openDestination);
 const current=localClock(whole?undefined:zone,now);
 if(!current||!date(startDate)||!date(endDate)||startDate<=current.date||endDate<startDate||Date.parse(endDate)-Date.parse(startDate)>13*DAY)fail('اختر 1–14 يومًا مستقبلية وفق توقيت الوجهة');
 const start=parseTime(f.start),end=parseTime(f.end);
 if(start===null||end===null||end-start<120)fail('حدد وقتًا صالحًا لليوم لا يقل عن ساعتين');
 if(!Array.isArray(f.interests)||new Set(f.interests).size!==f.interests.length||f.interests.some(x=>!interests.includes(x)))fail('اهتمامات غير صالحة');
 function limit(v,min,max){if(v==='')return undefined;if(typeof v!=='string'||!/^\d{1,3}$/.test(v)||Number(v)<min||Number(v)>max)fail('راجع الحدود العددية');return Number(v)}
 const maxDailyActivities=limit(f.maxDailyActivities,1,40),minGapMinutes=limit(f.minGap,0,180);
 if(!Array.isArray(f.fixed))fail('راجع المواعيد الثابتة');
 const fixedAppointments=f.fixed.map(a=>{
  const at=parseTime(a.start),duration=limit(a.duration,1,720);
  if(!date(a.date)||a.date<startDate||a.date>endDate||!str(a.title,200)||!str(a.place,300)||at===null||duration===undefined||at<start||at+duration>end)fail('راجع الموعد الثابت ووقته ومكانه');
  return {date:a.date,title:a.title.trim(),place:a.place.trim(),start:at,duration};
 });
 checkOverlap(fixedAppointments);
 return {requestId:id,destination:destination?.trim(),startDate,endDate,planning:{...(basePlace===undefined?{}:{basePlace:basePlace.trim()}),zone:zone?.trim(),mode,start,end},activityPreferences:{interests:[...f.interests],...(maxDailyActivities===undefined?{}:{maxDailyActivities}),...(minGapMinutes===undefined?{}:{minGapMinutes})},fixedAppointments};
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
// Only a comparison matching the current leg and its window can be used.
// Changing the mode is not approval; the caller must discard old review.
function chooseComparedMode(selection,comparison){
 const alt=comparison?.alternative;
 if(!selection||comparison?.canApprove!==false||alt?.status!=='provider_estimate'||alt.fitsWindow!==true||!['walk','transit'].includes(alt.mode)||alt.mode===comparison.selectedMode||!Number.isInteger(alt.arrival)||alt.arrival<comparison.departure||alt.arrival>comparison.deadline)fail('البديل غير متاح؛ أعد المراجعة');
 const d=selection.days.find(x=>x.dayId===comparison.dayId),leg=d?.legs.find(x=>x.transitionId===comparison.transitionId);
 if(!leg||leg.mode!==comparison.selectedMode||leg.departure!==comparison.departure||leg.deadline!==comparison.deadline)fail('تغير الانتقال؛ أعد المراجعة');
 return {...selection,days:selection.days.map(x=>x.dayId!==d.dayId?x:{...x,legs:x.legs.map(l=>l.transitionId===leg.transitionId?{...l,mode:alt.mode}:l)})};
}
function repairAcceptance(draft,repair){
 if(draft?.status!=='itinerary_draft'||repair?.status!=='route_repair_preview'||repair.saved!==false||repair.canApprove!==false||repair.routeReviewRequired!==true||!uuid(repair.editId)||!Number.isSafeInteger(draft.trip?.revision)||repair.proposal?.baseRevision!==draft.trip.revision||repair.proposal?.next?.id!==draft.trip.id||!repair.changes?.length)fail('تغيرت المسودة؛ أعد المراجعة');
 return {editId:repair.editId,baseRevision:draft.trip.revision};
}
// Reuse confirmed stops only when the server returns an unchanged identity
// on the same day, at the next revision. Times always come from the template.
function repairSelection(template,prior){
 const fresh=require('./trip-presentation.cjs').routeSelection(template);
 if(!prior||prior.tripId!==fresh.tripId||prior.baseRevision+1!==fresh.baseRevision)return fresh;
 return {...fresh,compareBlockedMode:prior.compareBlockedMode===true,days:fresh.days.map(d=>{
  const old=prior.days.find(x=>x.dayId===d.dayId&&x.date===d.date&&x.zone===d.zone);
  if(!old)return d;
  const stops=d.stops.map(p=>{
   const v=old.stops.find(s=>s.id===p.id&&s.label===p.label&&s.confirmed===true&&/^[A-Za-z0-9_-]{1,256}$/.test(s.placeId));
   return v?{...p,placeId:v.placeId,confirmed:true}:p;
  });
  const legs=d.legs.map(l=>{
   const v=old.legs.find(x=>x.transitionId===l.transitionId&&x.from===l.from&&x.to===l.to);
   return v&&['walk','transit'].includes(v.mode)&&stops.find(p=>p.id===l.from)?.confirmed&&stops.find(p=>p.id===l.to)?.confirmed?{...l,mode:v.mode}:l;
  });
  return {...d,stops,legs};
 })};
}
function candidateEdit(e,revision,candidateId){
 if(!Number.isSafeInteger(revision)||!['replace','complete'].includes(e?.kind))fail('تعديل غير صالح');
 const replace=e.kind==='replace',target=replace?e.activityId:e.dayId;
 if(typeof target!=='string'||!target||candidateId!==undefined&&(typeof candidateId!=='string'||!candidateId))fail('اختر النشاط واليوم');
 return {kind:replace?(candidateId===undefined?'replacement-options':'replace'):(candidateId===undefined?'completion-options':'complete-day'),baseRevision:revision,...(replace?{activityId:target}:{dayId:target}),...(candidateId===undefined?{}:{candidateId})};
}
module.exports={previewFields,initialForm,journeyFixtureForm,buildGeneration,buildWholeGeneration,draftEdit,approvalReady,chooseComparedMode,repairAcceptance,repairSelection,candidateEdit};
