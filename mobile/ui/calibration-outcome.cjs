const reasons=new Map([
 ['fixed_changed','غيّر المقترح الموعد المحمي. يبقى موعد برادو يوم 23 يناير الساعة 15:00 بتوقيت مدريد.'],
 ['missing_leg','ينقص المقترح انتقال بين محطتين.'],
 ['expired_approval','انتهت صلاحية حفظ المسودة. يمكنك قراءة البرنامج المسجّل دون إرسال طلب جديد.'],
 ['needs_review','تعذّر التحقق من اكتمال البرنامج.']
]);
const pad=n=>String(n).padStart(2,'0');
function visitLine(v){
 if(typeof v?.title!=='string'||!v.title.trim()||v.title.length>180)return null;
 const t=v.start;
 if(!Number.isInteger(t)||t<0||t>=1440)return null;
 return pad(Math.floor(t/60))+':'+pad(t%60)+' · '+v.title.trim();
}
function dayLines(day){
 if(typeof day?.date!=='string'||!/^2027-01-2[2-5]$/.test(day.date)||!Array.isArray(day.visits))return [];
 const lines=day.visits.slice(0,40).map(visit=>visitLine(visit)).filter(Boolean);
 return lines.length?[day.date,...lines]:[];
}
function calibrationOutcome(job){
 const review=job?.review;
 if(job?.status==='unknown_outcome'&&review?.reason==='timeout'){
  return {title:'انتهت مهلة انتظار النموذج',question:'قد يكون الطلب قد نُفّذ. استرجع حالته فقط دون إعادة الإرسال.'};
 }
 if(job?.status!=='unavailable'||!reasons.has(review?.reason))return null;
 const lines=Array.isArray(review.days)?review.days.slice(0,4).flatMap(day=>dayLines(day)):[];
 return {title:review.reason==='expired_approval'?'انتهت صلاحية الحفظ':'البرنامج يحتاج إلى مراجعة',question:reasons.get(review.reason),
  reviewText:lines.length?['مقترح للقراءة فقط',...lines].join('\n'):null};
}
module.exports={calibrationOutcome};
