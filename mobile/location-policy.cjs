// Foreground one-shot location, with explicit purpose and no network/storage.
const fail=(code,message)=>Object.assign(Error(message),{code});
const validPoint=p=>!!p&&typeof p.latitude==='number'&&Number.isFinite(p.latitude)&&Math.abs(p.latitude)<=90&&typeof p.longitude==='number'&&Number.isFinite(p.longitude)&&Math.abs(p.longitude)<=180;
const MAX_AGE=120000,ROUTE_ACCURACY=50;
function checkedFix(fix,purpose,now=Date.now()){
 if(!['nearby','active'].includes(purpose)||!validPoint(fix?.point)||!Number.isFinite(fix.accuracyMeters)||fix.accuracyMeters<0||fix.accuracyMeters>20000||!Number.isFinite(Date.parse(fix.capturedAt))||Date.parse(fix.capturedAt)>now||now-Date.parse(fix.capturedAt)>MAX_AGE)throw fail('LOCATION_STALE','أعد تحديد الموقع؛ القراءة غير صالحة أو مضى عليها أكثر من دقيقتين');
 if(purpose==='active'&&fix.accuracyMeters>ROUTE_ACCURACY)throw fail('LOCATION_APPROXIMATE','دقة الموقع غير كافية لإعادة التخطيط؛ اختر محطة أو مكانًا معروفًا يدويًا');
 return fix;
}
function nearbyOrigin(fix,now=Date.now()){
 const f=checkedFix(fix,'nearby',now);
 // Include rounding uncertainty in addition to reported sensor uncertainty.
 const accuracyMeters=Math.ceil(f.accuracyMeters)+160;
 if(accuracyMeters>20000)throw fail('LOCATION_APPROXIMATE','دقة الموقع غير مناسبة لنطاق البحث؛ حدد الحي يدويًا');
 return {kind:'point',point:{latitude:Number(f.point.latitude.toFixed(3)),longitude:Number(f.point.longitude.toFixed(3))},accuracyMeters};
}
function activeOrigin(fix,now=Date.now()){
 const f=checkedFix(fix,'active',now);return {point:{latitude:f.point.latitude,longitude:f.point.longitude},confirmed:true};
}
function createLocationReader(api,{clock=Date.now,timeoutMs=20000}={}){
 let pending=false;
 return async function read(purpose,{fixture=false,isForeground=()=>true}={}){
  if(pending)throw fail('LOCATION_BUSY','هناك طلب موقع لم ينته؛ استخدم التحديد اليدوي');
  if(!['nearby','active'].includes(purpose)||!isForeground())throw fail('LOCATION_FOREGROUND_REQUIRED','افتح الشاشة أولًا');
  pending=true;
  let timer;
  // A timeout discards the result; it cannot cancel a native one-shot call.
  // Keep the gate held until the native call actually settles.
  const work=(async()=>{
   if(!await api.hasServicesEnabledAsync())throw fail('LOCATION_DISABLED','خدمات الموقع مغلقة؛ استخدم التحديد اليدوي');
   let permission=await api.getForegroundPermissionsAsync();
   if(permission.status!=='granted'&&permission.canAskAgain!==false)permission=await api.requestForegroundPermissionsAsync();
   if(permission.status!=='granted')throw fail('LOCATION_DENIED','لم تسمح بالموقع؛ يمكنك التحديد يدويًا');
   if(!isForeground())throw fail('LOCATION_FOREGROUND_REQUIRED','أعد الطلب من الشاشة المفتوحة');
   if(purpose==='active'&&(permission.android?.accuracy==='coarse'||permission.ios?.accuracy==='reduced'))throw fail('LOCATION_APPROXIMATE','إذن الموقع التقريبي كافٍ للاكتشاف، لا لإعادة التخطيط؛ استخدم محطة معروفة يدويًا');
   const r=await api.getCurrentPositionAsync({accuracy:purpose==='active'?api.Accuracy.High:api.Accuracy.Balanced,mayShowUserSettingsDialog:false});
   if(!isForeground())throw fail('LOCATION_FOREGROUND_REQUIRED','تم تجاهل القراءة بعد مغادرة الشاشة');
   if(!validPoint(r?.coords)||!Number.isFinite(r.coords.accuracy)||!Number.isFinite(r.timestamp))throw fail('LOCATION_INVALID','تعذر الحصول على قراءة صالحة');
   const value={point:{latitude:r.coords.latitude,longitude:r.coords.longitude},accuracyMeters:Math.ceil(r.coords.accuracy),capturedAt:new Date(r.timestamp).toISOString(),fixture:false};
   checkedFix(value,purpose,clock());
   // Fixture exercises real permission locally but substitutes a synthetic
   // point before returning to UI. Never send a real device coordinate to it.
   return fixture?{...value,point:{latitude:42,longitude:2},fixture:true}:value;
  })();
  work.then(()=>{pending=false},()=>{pending=false});
  try{return await Promise.race([work,new Promise((_,reject)=>{timer=setTimeout(()=>reject(fail('LOCATION_TIMEOUT','تعذر تحديد الموقع خلال المهلة؛ استخدم التحديد اليدوي')),timeoutMs)})])}
  finally{clearTimeout(timer)}
 };
}
module.exports={checkedFix,nearbyOrigin,activeOrigin,createLocationReader,MAX_AGE,ROUTE_ACCURACY};
