// Transient place selection: only exact returned IDs, no automatic match.
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(x);
const str=(x,n)=>typeof x==='string'&&x.trim().length>0&&x.length<=n&&!/[\x00-\x1f\x7f]/.test(x);
const fail=m=>{throw Error(m)};
const MAX_AGE=5*60000;
function placeQuery(label,locality){
 if(!str(label,300)||!str(locality,95))fail('أدخل اسم المكان والمدينة والدولة، دون عنوان خاص أو بيانات شخصية');
 return {query:label.trim()+' — '+locality.trim()};
}
function mapLink(s){
 // Provider link only; never launch arbitrary schemes or look-alike hosts.
 return typeof s==='string'&&s.length<=2000&&/^https:\/\/(?:maps\.google\.com|www\.google\.com|maps\.app\.goo\.gl)\/(?:maps(?:[/?]|$)|[A-Za-z0-9_-]+(?:[/?]|$))/.test(s)?s:null;
}
function candidates(report,now=Date.now()){
 if(report?.status!=='place_candidates'||report.source!=='Google Maps'||!Array.isArray(report.places))fail('لم تصل نتائج بحث صالحة');
 const at=Date.parse(report.retrievedAt);
 if(!Number.isFinite(at)||at>now+60000||now-at>MAX_AGE)fail('نتائج البحث قديمة؛ اطلب بحثًا جديدًا');
 const seen=new Set(),places=[];
 for(const p of report.places.slice(0,5)){
  if(!id(p?.placeId)||!str(p.name,500)||seen.has(p.placeId))continue;
  seen.add(p.placeId);places.push({placeId:p.placeId,name:p.name,address:str(p.address,1000)?p.address:null,mapUrl:mapLink(p.mapUrl)});
 }
 return {places,receivedAt:now};
}
function selectPlace(result,placeId,now=Date.now()){
 if(!result||!Number.isFinite(result.receivedAt)||now<result.receivedAt||now-result.receivedAt>MAX_AGE)fail('انتهت صلاحية نتائج البحث؛ أعد البحث');
 const p=result.places.find(x=>x.placeId===placeId);
 if(!p)fail('اختر مكانًا من النتائج المعروضة');
 return {placeId:p.placeId,confirmed:true};
}
// Only one explicit search in flight in a device session; no retries or
// cached provider responses outside the mounted picker.
function createPlaceSearchGate(){
 let active=false;
 return async function search(request,query){
  if(active)fail('انتظر انتهاء البحث الجاري؛ لا يوجد طلب تلقائي آخر');
  active=true;
  try{return await request('/places/preview',query)}finally{active=false}
 };
}
module.exports={placeQuery,candidates,selectPlace,createPlaceSearchGate,id,MAX_AGE};
