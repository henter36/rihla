const {clock,dayDate,minutes}=require('./format.cjs');
const {travelTimeReview}=require('./travel-time-review.cjs');
const reasons=new Map([
 ['fixed_changed','لم يحافظ المقترح على الموعد المحمي. يبقى موعد برادو يوم 23 يناير الساعة 15:00 بتوقيت مدريد.'],
 ['missing_leg','لم يكتمل التحقق من انتقال بين محطتين، بما في ذلك نقطة المغادرة والوصول والمدة وأي توقف وسيط. هذا المقترح للقراءة فقط ولا يمكن حفظه. يمكنك اختيار «استرجع الطلب السابق دون بحث جديد» لعرض النتيجة المسجّلة نفسها، وليس لتصحيحها.'],
 ['expired_approval','انتهت صلاحية حفظ المسودة. يمكنك قراءة البرنامج المسجّل دون إرسال طلب جديد.'],
 ['needs_review','تعذّر التحقق من اكتمال البرنامج.']
]);
function visitLine(v,conflict){
 if(typeof v?.title!=='string'||!v.title.trim()||v.title.length>180)return null;
 const t=v.start;
 if(!Number.isInteger(t)||t<0||t>=1440)return null;
 const duration=v.durationMinutes;
 const label=Number.isInteger(duration)&&duration>0&&duration<=1440?
  minutes(duration):'المدة غير متاحة';
 return (conflict?'غير معتمد · ':'')+clock(t)+' · '+v.title.trim()+' · '+label;
}
const orderText=new Map([
 ['visit_before_arrival','موعد زيارة يسبق الوصول إلى المدينة.'],
 ['visit_after_departure','موعد زيارة بعد مغادرة المدينة.'],
 ['transfer_before_arrival','انتقال محلي يسبق الوصول إلى المدينة.'],
 ['transfer_after_departure','انتقال محلي بعد مغادرة المدينة.']
]);
function dayLines(day,conflict,input){
 if(typeof day?.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day.date)||day.date<input.startDate||day.date>input.endDate||!Array.isArray(day.visits))return [];
 const lines=day.visits.slice(0,40).map(visit=>visitLine(visit,conflict)).filter(Boolean);
 const warnings=Array.isArray(day.transportOrder)?day.transportOrder.map(key=>orderText.get(key)).filter(Boolean):[];
 return [dayDate(day.date),...warnings,...(lines.length?lines:['لا تتوفر تفاصيل زيارات لهذا اليوم.'])];
}
const madrid={startDate:'2027-01-22',endDate:'2027-01-25',
 fixedAppointments:[{place:'متحف برادو',date:'2027-01-23',start:900,duration:60}]};
function reviewQuestion(review,item){
 const messages=travelTimeReview(review,item);
 const protectedTime=review.reason==='fixed_changed'&&item;
 const reason=protectedTime?'لم يحافظ المقترح على الموعد المحمي. يبقى موعدك الأصلي دون تغيير.':reasons.get(review.reason);
 if(!messages.length||review.reason!=='needs_review')messages.unshift(reason);
 if(review.transportOrder===true)messages.push('ترتيب النقل يتعارض مع أوقات البرنامج.');
 return messages.join(' ');
}
function calibrationOutcome(job,item){
 const review=job?.review;
 if(job?.status==='unknown_outcome'&&review?.reason==='timeout'){
  return {title:'انتهت مهلة انتظار النموذج',question:'قد يكون الطلب قد نُفّذ. استرجع حالته فقط دون إعادة الإرسال.'};
 }
 if(job?.status!=='unavailable'||!reasons.has(review?.reason))return null;
 const conflict=review.reason==='fixed_changed';
 const input=item?.input??madrid;
 const count=1+(Date.parse(input.endDate)-Date.parse(input.startDate))/86400000;
 const lines=Array.isArray(review.days)?review.days.slice(0,count).flatMap(day=>dayLines(day,conflict,input)):[];
 const fixed=input.fixedAppointments?.[0];
 if(conflict&&fixed&&lines.length)lines.unshift('الموعد المحمي · '+fixed.place+' · '+dayDate(fixed.date)+' · من '+clock(fixed.start)+' إلى '+clock(fixed.start+fixed.duration));
 const question=reviewQuestion(review,item);
 const heading=item?'مقترح للقراءة فقط · الأوقات بحسب التوقيت المحلي لكل يوم':'مقترح للقراءة فقط · الزيارات المتاحة بتوقيت مدريد';
 return {title:review.reason==='expired_approval'?'انتهت صلاحية الحفظ':'البرنامج يحتاج إلى مراجعة',question,
  reviewText:lines.length?[heading,'تفاصيل التنقل والمبيت غير معروضة هنا.',...lines].join('\n'):null};
}
module.exports={calibrationOutcome};
