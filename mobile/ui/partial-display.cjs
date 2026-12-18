// #643. Only consume the dedicated, authorized projection. Never repair it from v3.
const {clock,minutes}=require('./format.cjs');
const minute=m=>Number.isInteger(m)&&m>=0&&m<1440;
const modes={walk:'مشيًا',car:'بالسيارة',transit:'نقل عام',taxi:'سيارة أجرة',bike:'بالدراجة',rail:'بالقطار',flight:'بالطائرة',ferry:'بالعبّارة',other:'تنقّل'};
const flags={unknown:'فيه انتقال غير متحقق',estimated:'فيه انتقال تقديري',conflict:'فيه تعارض',held:'موعد يحتاج مراجعة'};
const zoneCities=new Map([
 ['Europe/Madrid','مدريد'],['Europe/London','لندن'],['Europe/Paris','باريس'],['Europe/Rome','روما'],
 ['Asia/Riyadh','الرياض'],['Asia/Dubai','دبي'],['Europe/Istanbul','إسطنبول'],['Africa/Cairo','القاهرة'],
 ['Europe/Amsterdam','أمستردام'],['Europe/Vienna','فيينا'],['Asia/Tokyo','طوكيو'],['Asia/Bangkok','بانكوك'],
 ['Asia/Baku','باكو'],['Asia/Tbilisi','تبليسي'],['Asia/Kuala_Lumpur','كوالالمبور'],['Asia/Jakarta','جاكرتا'],
]);
function localTime(zone){
 const city=zoneCities.get(zone);
 return city?'بتوقيت '+city:'بالتوقيت المحلي للوجهة';
}
const reasons={
 held:'راجع الموعد المحمي في سجلك قبل الحفظ.',
 conflict:'يتعارض وقت الوصول مع بداية الموعد. راجع الانتقال السابق.',
 unknown:'لم نتحقق من وقت الوصول.',
 estimated:'مدة الانتقال تقديرية والوصول غير مؤكد.',
 verified:'تحقق وقت الوصول وحده. لم نتحقق من بقية تفاصيل الرحلة.',
};
function explanation(days){
 const reason=priority.find(key=>days.some(d=>d.status===key));
 return 'مسودة، غير جاهزة للتنفيذ. '+(reasons[reason]??'لم نتحقق من التوفر.');
}
const priority=['held','conflict','unknown','estimated','verified'];
function check(value){
 if(!value)throw new Error('Invalid partial display');
}
function arrival(leg,start){
 check(minute(leg.arriveAt)&&leg.checkedAt&&leg.evidenceRef);
 const delta=leg.arriveAt-start;
 check(leg.status===(delta>0?'conflict':'verified'));
 const time='الوصول المتحقق '+clock(leg.arriveAt);
 if(delta>0)return time+'، بعد البداية بـ '+delta+' دقيقة. راجع ما يسبق الموعد.';
 const margin=delta===0?'عند البداية تمامًا':'قبل البداية بـ '+(-delta)+' دقيقة';
 return time+'، '+margin+'. تحقق شرط الوقت فقط، ولا ضمان للجاهزية.';
}
function timingNote(leg,from){
 const end=from.start+from.durationMinutes;
 if(leg.status!=='verified'||leg.arriveAt>end||!minute(end))return '';
 return ' ينتهي النشاط السابق عند '+clock(end)+'، فلا يتضح كيف ستنتقل منه في الوقت المتاح.';
}
function transition(leg,from,to){
 check(leg&&leg.fromId===from.id&&leg.toId===to.id);
 const status=leg.status;
 if(status==='unknown')return {status,text:'الانتقال غير معروف. لم نتحقق من الوصول.'};
 const mode=modes[leg.mode];
 const prefix=typeof mode==='string'?mode+' · ':'';
 if(status==='estimated'){
  check(Number.isInteger(leg.durationMinutes)&&leg.durationMinutes>0);
  return {status,text:prefix+minutes(leg.durationMinutes)+' تقديريًا. الوصول غير مؤكد.'};
 }
 return {status,text:prefix+arrival(leg,to.start)+timingNote(leg,from)};
}
function entry(item,day){
 if(item.kind==='tentative')return {...item,fixed:false};
 check(item.kind==='protected');
 const {binding,snapshot:s}=item.slot;
 if(binding!=='current'){
  const reasons={changed:'تغيّر الموعد في سجلك.',withdrawn:'سُحب الموعد من سجلك.'};
  return {held:true,title:reasons[binding]??'تعذّر مطابقة الموعد بسجلك.'};
 }
 check(s.ref&&s.localId&&s.revision!=null&&s.date===day.date&&s.zone===day.zone);
 return {fixed:true,id:s.localId,title:s.title,start:s.start,durationMinutes:s.durationMinutes,renamed:s.titleFromRecord};
}
function card(row,leg){
 if(row.held)return row;
 check(row.id&&minute(row.start)&&row.title&&Number.isInteger(row.durationMinutes)&&row.durationMinutes>0);
 return {fixed:row.fixed,title:row.title,renamed:row.renamed,leg,
  time:clock(row.start),duration:row.durationMinutes};
}
function dayView(day){
 if(day.coverage==='uncovered')return {date:day.date,flag:'بلا برنامج',cards:[]};
 check(day.coverage==='present'&&day.zone);
 const rows=day.entries.map(item=>entry(item,day));
 let cursor=0;
 const cards=rows.map((row,i)=>{
  const previous=rows[i-1];
  if(!previous||previous.held||row.held)return card(row,null);
  const leg=row.fixed?day.entries[i].slot.inbound:day.legs[cursor++];
  return card(row,transition(leg,previous,row));
 });
 const states=new Set(cards.map(r=>r.held?'held':r.leg?.status));
 const focus=cards.find(r=>r.fixed&&r.leg);
 const worst=priority.find(key=>states.has(key));
 const status=['held','conflict'].includes(worst)?worst:focus?.leg.status??worst;
 return {date:day.date,localTime:localTime(day.zone),flag:flags[status],status,cards};
}
function display(p,context){
 check(p.version===1&&p.readiness==='draft'&&p.total===null&&p.canApprove===false&&p.bookingExecuted===false);
 check(p.trip.id===context.tripId);
 const recovered=context.recover&&p.trip.revision===context.revision+1&&p.save.reason==='already_saved';
 check(recovered||p.trip.revision===context.revision);
 if(context.requestId)check(p.requestId===context.requestId);
 const date=new Date(p.startDate+'T00:00:00Z');
 const days=p.days.map(day=>{
  check(day.date===date.toISOString().slice(0,10));
  date.setUTCDate(date.getUTCDate()+1);
  return dayView(day);
 });
 check(days.length&&days.at(-1).date===p.endDate);
 const held=days.some(d=>d.status==='held');
 const saved=!held&&p.save.reason==='already_saved';
 const allowed=!held&&p.save.canSaveDraft===true&&p.save.reason===null;
 return {days,saved,allowed,held,message:explanation(days),missing:days.some(d=>!d.localTime)};
}
function savedId(receipt,context){
 check(receipt.status==='itinerary_saved'&&receipt.readiness==='draft'&&receipt.bookingExecuted===false);
 check(receipt.trip.id===context.tripId&&receipt.trip.revision===context.revision+1);
 return receipt.trip.id;
}
// Route by the authenticated listing only. Missing identity must not trigger a raw read.
function partialTarget(summary,tripId,offline){
 if(summary&&summary.referencePlanVersion!==3&&summary.readiness!=='draft')return null;
 if(offline)return {error:'اتصل بالإنترنت للتحقق من سجل الموعد.'};
 if(summary?.id!==tripId||!Number.isSafeInteger(summary.revision)||summary.revision<1){
  return {error:'تعذّر التحقق من نسخة المسودة. أعد فتح رحلاتي.'};
 }
 return {tripId,revision:summary.revision};
}
module.exports={display,savedId,partialTarget};
