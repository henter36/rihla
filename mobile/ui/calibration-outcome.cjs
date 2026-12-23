const {clock,dayDate,minutes}=require('./format.cjs');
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
function dayLines(day,conflict){
 if(typeof day?.date!=='string'||!/^2027-01-2[2-5]$/.test(day.date)||!Array.isArray(day.visits))return [];
 const lines=day.visits.slice(0,40).map(visit=>visitLine(visit,conflict)).filter(Boolean);
 return [dayDate(day.date),...(lines.length?lines:['لا تتوفر تفاصيل زيارات لهذا اليوم.'])];
}
function calibrationOutcome(job){
 const review=job?.review;
 if(job?.status==='unknown_outcome'&&review?.reason==='timeout'){
  return {title:'انتهت مهلة انتظار النموذج',question:'قد يكون الطلب قد نُفّذ. استرجع حالته فقط دون إعادة الإرسال.'};
 }
 if(job?.status!=='unavailable'||!reasons.has(review?.reason))return null;
 const conflict=review.reason==='fixed_changed';
 const lines=Array.isArray(review.days)?review.days.slice(0,4).flatMap(day=>dayLines(day,conflict)):[];
 // Review rows have no stable appointment ID. Keep the pinned time separate from model visits.
 if(conflict&&lines.length)lines.unshift('الموعد المحمي · متحف برادو · '+dayDate('2027-01-23')+' · من 15:00 إلى 16:00');
 return {title:review.reason==='expired_approval'?'انتهت صلاحية الحفظ':'البرنامج يحتاج إلى مراجعة',question:reasons.get(review.reason),
  reviewText:lines.length?['مقترح للقراءة فقط · الزيارات المتاحة بتوقيت مدريد','تفاصيل التنقل والمبيت غير معروضة هنا.',...lines].join('\n'):null};
}
module.exports={calibrationOutcome};
