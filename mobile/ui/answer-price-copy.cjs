// Read the server's selected breakdown, including the proposed selection in a preview.
const flight=new Set(['flight','plane','air','fly']);
function travelLabels(summary,view){
 const missing=new Set(summary.missing.map(row=>row.id));
 const selected=new Set(summary.selected.map(row=>row.id));
 const legs=[view.outbound,...view.intercity,view.return].filter(Boolean);
 return legs.map(leg=>{
  const option=[leg.recommended,...leg.alternatives].find(o=>o&&selected.has(o.id));
  const type=flight.has(option?.mode)?'الطيران':'السفر';
  return {type,id:leg.id,excluded:missing.has(option?.id??leg.id)};
 });
}
function exclusions(summary,view){
 const legs=travelLabels(summary,view);
 const omitted=legs.filter(leg=>leg.excluded);
 const names=[];
 if(legs.length&&omitted.length===legs.length){
  names.push(legs.every(leg=>leg.type==='الطيران')?'الطيران':'السفر');
 }else{
  const directions={outbound:'الذهاب',return:'العودة'};
  for(const leg of omitted)names.push('تكلفة '+(directions[leg.id]??'السفر بين المدن')+' كاملة');
 }
 if(view.lodging.length)names.push('المبيت');
 return names.length?'لا يشمل '+[...new Set(names)].join(' و'):'';
}
function roomDifference(summary,before,after){
 const room=id=>summary.options.find(row=>row.id===id&&row.basis==='one_room_reference'&&row.observedAt&&Number.isFinite(row.amount));
 const a=room(before),b=room(after);
 if(!a||!b)return 'سعر المقارنة غير متاح لأحد الخيارين.';
 if(a.currency!==b.currency)return 'العملتان مختلفتان، لم نحسب فرق السعر.';
 if(a.quantity!==b.quantity)return 'عدد الليالي مختلف، لم نحسب فرق السعر.';
 const difference=b.amount-a.amount;
 if(!difference)return 'السعر نفسه لغرفة واحدة خلال الإقامة.';
 const value=new Intl.NumberFormat('en-US',{maximumFractionDigits:3}).format(Math.abs(difference));
 return ['لغرفة واحدة',a.quantity+' ليالٍ',a.amount+' '+a.currency+' مقابل '+b.amount+' '+b.currency,
  (difference>0?'أعلى بمقدار ':'أقل بمقدار ')+value+' '+a.currency].join(' · ');
}
module.exports={exclusions,roomDifference};
