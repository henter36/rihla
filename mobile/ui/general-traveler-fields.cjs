// Rehearsal data only. No access to the session, profile, credentials or network.
// Preserve wall times separately from the explicit offsets supplied by the traveler.
// Never infer the destination's time from the browser.
const {localPoint}=require('./traveler-local-time.cjs');
const digits=s=>String(s).trim().replace(/[٠-٩]/g,c=>'٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace('٫','.');
function stamp({date,time,offset}){
 if(!offset)throw new Error('أدخل فرق التوقيت المحلي لحفظ وقت السفر. لم يُرسل الطلب.');
 const local=date+'T'+digits(time);
 const iso=local+':00'+offset;
 if(!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(local)||
    !/^(Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.test(offset)||
    !Number.isFinite(Date.parse(iso))||new Date(date).toISOString().slice(0,10)!==date){
  throw new Error('راجع التاريخ والوقت وفرق التوقيت المحلي.');
 }
 return iso;
}
function interval({from,to},zone){
 if(!from)throw new Error('أدخل بداية الفترة أو احذفها.');
 const resolve=p=>stamp(localPoint({...p,time:digits(p.time)},zone));
 const earliest=resolve(from),latest=to?resolve(to):earliest;
 if(Date.parse(earliest)>Date.parse(latest))throw new Error('نهاية الفترة تسبق بدايتها.');
 return {earliest,latest};
}
function cost(amount,unit){
 const value=digits(amount),currency=unit?.trim().toUpperCase();
 if(!/^\d+(?:\.\d+)?$/.test(value)||!Number.isFinite(Number(value))||!currency||!/^[A-Z]{3}$/.test(currency)){
  throw new Error('راجع قيمة الميزانية ورمز العملة.');
 }
 return {amount:Number(value),currency};
}
function travelerScenario(fields){
 const result={};
 for(const key of ['preferences','returnCity','returnArrivalDate','returnArrivalZone']){
  const value=fields[key]?.trim();
  if(value)result[key]=fields.choices&&key==='preferences'?fields[key]:value;
 }
 for(const key of ['arrival','departure']){
  if(fields[key])result[key]=interval(fields[key],fields[key].customZone?null:fields.appointmentZone);
 }
 if(result.arrival&&result.departure&&Date.parse(result.arrival.earliest)>Date.parse(result.departure.latest)){
  throw new Error('المغادرة تسبق الوصول. راجع التوقيت المحلي والتاريخ.');
 }
 if(fields.budget!=null&&String(fields.budget).trim())result.totalBudget=cost(fields.budget,fields.currency);
 if(typeof fields.dateLineCrossing==='boolean')result.dateLineCrossing=fields.dateLineCrossing;
 return Object.keys(result).length?result:undefined;
}
const gaps={
 ORIGIN_UNRESOLVED_V3:'يمكنك ترك مدينة الانطلاق فارغة. إعداد رحلة كاملة دونها غير متاح حاليًا.',
 DIFFERENT_RETURN_CITY_V3:'العودة إلى مدينة مختلفة عن مدينة الانطلاق غير مدعومة حاليًا.',
 DATE_LINE_NOT_PROVEN:'لم نتحقق بعد من ترتيب الأيام عند عبور خط التاريخ الدولي.'
};
function contractNotes(codes){
 return codes.map(code=>Object.hasOwn(gaps,code)?gaps[code]:'بعض تفاصيل هذه الرحلة غير مدعومة حاليًا.');
}
module.exports={travelerScenario,contractNotes};
