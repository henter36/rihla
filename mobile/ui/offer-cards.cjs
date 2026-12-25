const {fullDate}=require('./format.cjs');
const units={room:'للغرفة',person:'للشخص',party:'للمجموعة'};
function stayEstimate(group,price){
 const count=group.nights.length;
 if(count<2||new Set(group.nights).size!==count||!Object.hasOwn(units,price?.unit))return null;
 if(!Number.isFinite(price.amount)||price.amount<0||!price.currency)return null;
 const total=price.amount*count;
 if(!Number.isFinite(total))return null;
 return 'تقدير '+count+' ليالٍ · '+Number(total.toPrecision(12))+' '+price.currency+' '+units[price.unit]+' إذا ثبت سعر الليلة';
}
function travelTime(stamp){
 if(!stamp)return 'غير محدد';
 const date=fullDate(stamp.slice(0,10));
 return date?stamp.slice(11,16)+' · '+date:'غير محدد';
}
function choices(row){
 if(row.segment){
  const {alternatives,...primary}=row.segment;
  const split=row.lines.length-alternatives.length;
  return [{kind:'travel',id:primary.id,items:[primary,...alternatives].map((item,i)=>({
   item,lines:i?[row.lines[split+i-1]]:row.lines.slice(0,split)
  }))}];
 }
 const groups=row.groups??[];
 let offset=row.lines.length-groups.reduce((sum,g)=>sum+g.options.length,0);
 return groups.filter(g=>g.options.length).map(group=>({kind:'stay',id:group.id,group,
  items:group.options.map(item=>({item,lines:[row.lines[offset++]]}))}));
}
function sourcesFor(journey,set,index){
 return journey.optionSources?.find(s=>s.kind===set.kind&&s.id===set.id&&s.index===index)?.sources??[];
}
// Tab-only comparison, never an itinerary write. No itinerary facts or names in storage.
function comparison(requestId,set,store){
 const key=JSON.stringify(['rihla-choice',requestId,set.kind,set.id]);
 function read(){
  if(!requestId)return null;
  try{
   const index=JSON.parse(store().getItem(key));
   return Number.isInteger(index)&&index>=0&&index<set.items.length?index:null;
  }catch{return null}
 }
 function write(index){
  if(!requestId)return;
  try{
   if(index===null)store().removeItem(key);
   else store().setItem(key,String(index));
  }catch{/* Browser storage disabled. Keep the visible choice in React. */}
 }
 return {read,write};
}
module.exports={choices,sourcesFor,stayEstimate,comparison,travelTime};
