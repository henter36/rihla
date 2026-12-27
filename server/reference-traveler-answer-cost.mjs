// #603: comparable, dated estimates from the existing answer only.
// Never convert currencies, infer room count, or treat missing prices as free.
const norm=value=>typeof value==='string'?value.normalize('NFKC').trim().toLowerCase():null;
const person=new Set(['person','per person','per traveler','traveler','per passenger','passenger','per person one-way','per person per direction','للفرد','للشخص','للراكب']);
const adult=new Set(['adult','per adult','للبالغ']);
const group=new Set(['total','per group','group','per booking','per party','party','إجمالي','المجموعة','للمجموعة']);
const segmentTotal=new Set(['total per segment','total per direction','total one-way','per segment total','إجمالي المقطع','إجمالي الاتجاه']);
const room=new Set(['room/night','per room/night','per room per night','للغرفة/الليلة','للغرفة في الليلة']);
const count=value=>Number.isSafeInteger(value)&&value>=0?value:null;
function dated(value){
 return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value)&&Number.isFinite(Date.parse(value))&&
  new Date(value.slice(0,10)).toISOString().slice(0,10)===value.slice(0,10);
}
function nights(stay){
 if(!dated(stay.checkIn)||!dated(stay.checkOut)||stay.checkIn.length!==10||stay.checkOut.length!==10)return null;
 const value=(Date.parse(stay.checkOut)-Date.parse(stay.checkIn))/86400000;
 return Number.isSafeInteger(value)&&value>0?value:null;
}
function multiplier(unit,travelers,numberOfNights){
 const adults=count(travelers?.adults),children=count(travelers?.children);
 if(numberOfNights!==undefined){
  if(numberOfNights===null)return {reason:'NIGHTS_UNKNOWN'};
  if(room.has(unit))return {quantity:numberOfNights,basis:'one_room_reference',reason:'ROOM_COUNT_UNKNOWN'};
  return {reason:'UNIT_UNKNOWN'};
 }
 if(group.has(unit)||segmentTotal.has(unit))return {quantity:1,basis:'explicit_total'};
 if(person.has(unit)&&adults!==null&&children!==null&&adults+children>0)return {quantity:adults+children,basis:'all_travelers'};
 if(adult.has(unit)&&adults!==null&&adults>0&&children!==null)return {quantity:adults,basis:'adults_only',...(children>0?{reason:'CHILD_PRICE_UNKNOWN'}:{})};
 return {reason:person.has(unit)||adult.has(unit)?'TRAVELER_COUNT_UNKNOWN':'UNIT_UNKNOWN'};
}
function estimate(id,price,travelers,numberOfNights){
 if(price===null||price===undefined||price.basis==='unknown'||!Number.isFinite(price.amount)||price.amount<0||
  !/^[A-Z]{3}$/.test(price.currency)||!dated(price.observedAt))return {id,reason:'PRICE_UNKNOWN'};
 const {quantity,basis,reason}=multiplier(norm(price.unit),travelers,numberOfNights);
 if(quantity===undefined||!Number.isFinite(price.amount*quantity))return {id,reason:reason??'PRICE_UNKNOWN'};
 return {id,currency:price.currency,amount:price.amount*quantity,quantity,basis,unit:price.unit,observedAt:price.observedAt,priceBasis:price.basis,...(reason?{reason}:{})};
}
function optionCost(option,group,travelers,multiSegment){
 const cost=estimate(option.id,option[group.priceKey],travelers,group.nightCount);
 // A group total on one of several legs may be the same round-trip
 // quote, or a combined booking. Keep each quote visible, never sum it
 // as an independent segment without an explicit scope.
 if(multiSegment&&group.priceKey==='price'&&cost.basis==='explicit_total'&&!segmentTotal.has(norm(cost.unit))){
  return {...cost,basis:'travel_scope_reference',reason:'TRAVEL_PRICE_SCOPE_UNKNOWN'};
 }
 return cost;
}
function optionEstimates(view,travelers){
 const options=[],selected=[],segments=[view.outbound,...view.intercity,view.return].filter(Boolean);
 const groups=[
  ...segments.map(segment=>({
   id:segment.id,selectedOptionId:segment.selectedOptionId,options:[segment.recommended,...segment.alternatives].filter(Boolean),
   priceKey:'price',nightCount:undefined
  })),
  ...view.lodging.map(stay=>({...stay,priceKey:'pricePerNight',nightCount:nights(stay)}))
 ];
 for(const group of groups){
  for(const option of group.options){
   const cost=optionCost(option,group,travelers,segments.length>1);
   options.push(cost);
   if(option.id===group.selectedOptionId)selected.push(cost);
  }
  if(!group.selectedOptionId)selected.push({id:group.id,reason:'OPTION_UNKNOWN'});
 }
 return {options,selected};
}
function scheduledEstimates(days,travelers){
 const costs=[];
 for(const day of days)for(const entry of day.schedule){
  // A named local transport entry may repeat a main segment; without an
  // explicit association, do not double-count it in a trip subtotal.
  if(entry.kind==='transport')costs.push({id:entry.id,reason:'TRANSPORT_NOT_TOTALLED'});
  else if(entry.kind!=='rest'||entry.price!==null)costs.push(estimate(entry.id,entry.price,travelers));
 }
 return costs;
}
function subtotal(selected){
 const totals=new Map(),missing=[];
 for(const item of selected){
  if(item.reason)missing.push({id:item.id,reason:item.reason});
  if(item.amount!==undefined&&!['one_room_reference','travel_scope_reference'].includes(item.basis)){
   const sum=(totals.get(item.currency)??0)+item.amount;
   if(Number.isFinite(sum))totals.set(item.currency,sum);
   else missing.push({id:item.id,reason:'PRICE_UNKNOWN'});
  }
 }
 return {totals:[...totals].map(([currency,amount])=>({currency,amount})),missing};
}
export function travelerAnswerCost(view,context){
 const {options,selected}=optionEstimates(view,context.travelers);
 selected.push(...scheduledEstimates(view.days,context.travelers));
 return {scope:'selected_listed_items_only',isEstimate:true,complete:false,notIncluded:['unlisted_costs','local_transport'],
  ...subtotal(selected),options,selected};
}
