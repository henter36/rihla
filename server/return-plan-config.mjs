// #383: suggested, editable defaults; no inferred vehicle availability.
function minutes(raw,fallback){
 if(raw===undefined)return fallback;
 if(typeof raw!=='string'||!/^\d+$/.test(raw))throw new Error('RETURN_CONFIG_INVALID');
 const n=Number(raw);
 if(!Number.isSafeInteger(n)||!Number.isSafeInteger(n*60000))throw new Error('RETURN_CONFIG_INVALID');
 return n;
}
export function configuredReturnDefaults(env=process.env){
 const airport=minutes(env.RIHLA_RETURN_AIRPORT_MINUTES,180);
 const route=minutes(env.RIHLA_RETURN_ROUTE_MINUTES,15);
 const carReturn=minutes(env.RIHLA_RETURN_CAR_MINUTES,30);
 if(airport===0)throw new Error('RETURN_CONFIG_INVALID');
 return {
  airport:{minutes:airport,source:'suggested',basis:'احتياط مقترح قابل للتعديل، وليس سياسة الناقل'},
  route:{minutes:route,source:'suggested',basis:'هامش مقترح لتقلب مدة الانتقال'},
  carReturn:{minutes:carReturn,source:'suggested',basis:'وقت مقترح لإجراءات تسليم السيارة عند الحاجة'}
 };
}
