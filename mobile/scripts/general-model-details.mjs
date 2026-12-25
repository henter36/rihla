// Supplement the verified-facts view without promoting model claims to evidence.
// Keep the original response (including quotes) in the owner's ledger.
function links(item,urls=new Set()){
 if(!item||typeof item!=='object')return urls;
 for(const citation of item.citations??[]){
  try{
   const url=new URL(citation.url);
   if(url.protocol==='https:'&&!url.username&&!url.password)urls.add(url.href);
  }catch{/* An unusable citation does not invalidate the day. */}
 }
 for(const [key,value] of Object.entries(item))if(key!=='citations')links(value,urls);
 return urls;
}
function detail(title,value,lines=[]){
 const sources=[...links(value)];
 return {title,lines:lines.filter(Boolean),sources};
}
const availability={reported_available:'ذُكر توفره',reported_unavailable:'ذُكر عدم توفره',not_required:'ذُكر أنه لا يتطلب حجزًا'};
const clock=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
function visitDetail(v){
 const times=[];
 if(Number.isInteger(v.openingStart))times.push('يفتح '+clock(v.openingStart));
 if(Number.isInteger(v.openingEnd))times.push('يغلق '+clock(v.openingEnd));
 const price=v.price&&Number.isFinite(v.price.amount)?v.price.amount+' '+v.price.currency:null;
 return {...detail(v.title,v,[v.note,...times,price,availability[v.availability]]),...(v.id?{visitId:v.id}:{})};
}
function responseEntries(response){
 const entries=[];
 for(const item of response?.output??[]){
  if(item.type==='web_search_call')entries.push(detail('مصادر البحث',{citations:item.action?.sources??[]}));
  if(item.type==='message'){
   for(const part of item.content??[]){
    const annotations=part.annotations?.filter(a=>a.type==='url_citation')??[];
    entries.push(detail('مراجع الإجابة',{citations:annotations},[part.type==='output_text'&&!part.text.trim().startsWith('{')?part.text:null]));
   }
  }
 }
 return entries;
}
export function modelDetails({days,journey:j},response){
 const bound=new Set(j.dayBindings.map(b=>b.lodgingGroupId));
 const otherStays=j.lodging.filter(g=>!bound.has(g.id));
 return days.map((day,i)=>{
  const binding=j.dayBindings.find(b=>b.dayId===day.id);
  const stay=j.lodging.find(g=>g.id===binding?.lodgingGroupId);
  const entries=[detail('بداية اليوم',day.startPlace),...day.visits.map(v=>visitDetail(v)),
   ...day.legs.map((leg,n)=>detail('الانتقال '+(n+1),leg,[leg.note])),
   ...day.preliminaryOptions.map(o=>detail(o.title,o)),detail('نهاية اليوم',day.endPlace),
   detail('المبيت',stay)];
  if(i===0)entries.push(...responseEntries(response),...otherStays.map(g=>detail('مصادر المبيت',g)),detail('الذهاب',j.outbound),...j.intercity.map((leg,n)=>detail('السفر بين المدن '+(n+1),leg)));
  if(i===days.length-1)entries.push(detail('العودة',j.return));
  return {dayId:day.id,entries:entries.filter(e=>e.lines.length||e.sources.length)};
 });
}

// Source URLs stay scoped to one option. Group citations are not evidence
// for the price or availability of every alternative in the group.
export function optionSources(j){
 const result=[];
 function add(kind,id,index,option){
  const sources=[...links(option)];
  if(sources.length)result.push({kind,id,index,sources});
 }
 for(const group of j.lodging)group.options.forEach((o,i)=>add('stay',group.id,i,o));
 for(const segment of [j.outbound.segment,...j.intercity,j.return.segment].filter(Boolean)){
  const {alternatives,...primary}=segment;
  add('travel',segment.id,0,primary);
  alternatives.forEach((o,i)=>add('travel',segment.id,i+1,o));
 }
 return result;
}
