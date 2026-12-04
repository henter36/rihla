// Active-day form: explicit foreground fix or manual place, no storage.
const {activeOrigin}=require('./location-policy.cjs');
const {localClock,parseTime}=require('./trip-presentation.cjs');
const MIN=60000;
const id=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(s);
const fail=m=>{throw Error(m)};
const time=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
function activeWindow(day,now=Date.now()){
 const c=localClock(day.zone,now);
 return !!c&&c.date===day.date&&c.minute>=day.start&&c.minute+1<day.end&&day.end<=1439&&['walk','transit'].includes(day.mode);
}
function initializeActive(template,day,now=Date.now()){
 if(template.dayId!==day.id||template.date!==day.date||template.zone!==day.zone||!activeWindow(day,now))fail('إعادة التخطيط متاحة بعد بدء اليوم وقبل نهايته');
 const ids=template.completedIds;
 if(!Array.isArray(ids)||ids.some((x,i)=>template.activities[i]?.id!==x))fail('سجل الزيارات المكتملة يحتاج مراجعة');
 const c=localClock(day.zone,now),ready=Math.min(day.end-1,c.minute+5);
 return {completedCount:ids.length,skipIds:[],order:null,ready:time(ready),currentId:'',currentFix:null,capturedAt:null,stops:{}};
}
function remaining(t,f){
 const all=t.activities.slice(f.completedCount).filter(a=>!f.skipIds.includes(a.id));
 if(f.order===null)return all;
 if(f.order.length!==all.length||new Set(f.order).size!==all.length||f.order.some(k=>!all.some(a=>a.id===k)))fail('راجع ترتيب الأنشطة');
 return f.order.map(k=>all.find(a=>a.id===k));
}
function stopRows(t,f){return [...remaining(t,f).map(a=>({activityId:a.id,label:a.place,title:a.title,protected:a.protected})),{activityId:'$return',label:t.endPlace,title:'العودة',protected:true}]}
function changeHistory(t,f,count,now=Date.now()){
 const c=localClock(t.zone,now);
 if(!Number.isInteger(count)||count<t.completedIds.length||count>t.activities.length||!c||c.date!==t.date||t.activities.slice(0,count).some(a=>a.start+a.duration>c.minute))fail('يمكن تأكيد الزيارات المنتهية بالترتيب فقط');
 return {...f,completedCount:count,skipIds:[],order:null,stops:{}};
}
function toggleSkip(t,f,k){
 const a=t.activities.slice(f.completedCount).find(x=>x.id===k);
 if(!a||a.protected||a.completed)fail('لا يمكن تجاوز موعد محمي');
 return {...f,skipIds:f.skipIds.includes(k)?f.skipIds.filter(x=>x!==k):[...f.skipIds,k],order:null};
}
function reorder(t,f,k,delta){
 const all=remaining(t,f),i=all.findIndex(a=>a.id===k),j=i+delta;
 if(i<0||j<0||j>=all.length||all[i].protected||all[j].protected)return f;
 const order=all.map(a=>a.id);[order[i],order[j]]=[order[j],order[i]];
 return {...f,order};
}
function buildActive(t,day,f,now=Date.now()){
 if(!activeWindow(day,now)||!Number.isSafeInteger(t.baseRevision)||t.dayId!==day.id)fail('اليوم أو الإصدار غير صالح');
 const c=localClock(day.zone,now),readyAt=parseTime(f.ready);
 if(readyAt===null||readyAt<=c.minute||readyAt>=day.end)fail('حدد وقت استعداد لاحقًا للوقت الحالي وقبل نهاية اليوم');
 if((!f.currentFix&&!id(f.currentId))||!f.capturedAt||!Number.isFinite(Date.parse(f.capturedAt))||Date.parse(f.capturedAt)>now||now-Date.parse(f.capturedAt)>10*MIN)fail('أكد نقطة الانطلاق مجددًا؛ مدة صلاحيتها عشر دقائق');
 if(!Number.isInteger(f.completedCount)||f.completedCount<t.completedIds.length||f.completedCount>t.activities.length||t.activities.slice(0,f.completedCount).some(a=>a.start+a.duration>c.minute)||t.activities.slice(f.completedCount).some(a=>a.completed))fail('راجع الزيارات المكتملة');
 if(!Array.isArray(f.skipIds)||new Set(f.skipIds).size!==f.skipIds.length||f.skipIds.some(k=>!t.activities.slice(f.completedCount).some(a=>a.id===k&&!a.protected&&!a.completed)))fail('لا يمكن تجاوز موعد محمي');
 const current=f.currentFix?activeOrigin(f.currentFix,now):{placeId:f.currentId,confirmed:true};
 if(f.currentFix&&f.capturedAt!==f.currentFix.capturedAt)fail('أكد قراءة الموقع الحالية دون تغيير وقت الالتقاط');
 const stops=stopRows(t,f).map(row=>{
  const s=f.stops[row.activityId];
  if(!s?.confirmed||!id(s.placeId)||!['walk','transit'].includes(s.mode))fail('أكد جميع المحطات والوسائل، بما فيها العودة');
  return {activityId:row.activityId,label:row.label,mode:s.mode,endpoint:{placeId:s.placeId,confirmed:true}};
 });
 return {baseRevision:t.baseRevision,dayId:t.dayId,capturedAt:f.capturedAt,readyAt,current,completedIds:t.activities.slice(0,f.completedCount).map(a=>a.id),skipIds:[...f.skipIds],...(f.order===null?{}:{order:[...f.order]}),stops};
}
function activeApproval(t,review,accepted,now=Date.now()){
 if(!review||review.status!=='active_replan_ready'||review.canApprove!==true||review.baseRevision!==t.baseRevision||review.dayId!==t.dayId||typeof review.reviewId!=='string'||!Number.isFinite(Date.parse(review.expiresAt))||Date.parse(review.expiresAt)<=now||accepted!==true)fail('راجع التعديل وقائمة التجاوز ووقت الصلاحية');
 return {reviewId:review.reviewId,baseRevision:t.baseRevision,acceptChanges:true,acceptSkipIds:review.skipped.map(a=>a.id)};
}
function fixtureActiveTrip(now=Date.now()){
 // A synthetic time zone is chosen solely to provide a useful active window.
 for(const zone of ['Etc/UTC','Asia/Riyadh','America/Los_Angeles','Asia/Tokyo']){
  const c=localClock(zone,now);if(!c||c.minute<120||c.minute>1140)continue;
  const m=c.minute;
  return {days:[{id:'d1',date:c.date,zone,start:m-90,end:m+180,startPlace:'fixture-base',endPlace:'fixture-base',mode:'walk',activities:[{id:'fixture-done',title:'زيارة سابقة اصطناعية',place:'fixture-park',start:m-65,duration:25},{id:'fixture-flex',title:'فعالية مرنة اصطناعية',place:'fixture-workshop',start:m+10,duration:20,earliest:m,latest:m+45},{id:'fixture-fixed',title:'موعد ثابت اصطناعي (ليس حجزًا)',place:'fixture-museum',start:m+70,duration:30,fixed:true}]}]};
 }
 fail('تعذر إنشاء نافذة اختبار اليوم؛ أعد المحاولة');
}
module.exports={activeWindow,initializeActive,remaining,stopRows,changeHistory,toggleSkip,reorder,buildActive,activeApproval,fixtureActiveTrip};
