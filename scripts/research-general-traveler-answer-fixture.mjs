// Synthetic local test only. Nothing here is a travel fact or a quoted
// provider response. The transport rejects any nonsynthetic model.
const note='بيانات اختبار اصطناعية فقط — ليست نتيجة بحث أو حجز.';
const label=value=>typeof value==='string'&&value.trim()?value:null;
const textTime=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
const place=(name,city)=>({name,address:null,city,country:null,evidence:[]});
const endpoint=(city,country,zone)=>city?{city,country,zone}:null;
const entry=(title,at,duration,p)=>({kind:'activity',title,place:p,from:null,to:null,mode:null,start:textTime(at),
 end:at+duration<1440?textTime(at+duration):null,durationMinutes:duration,description:note,price:null,bookingUrl:null,note,evidence:[]});
function options(from,to){
 if(!from||!to)return null;
 const option=carrier=>({mode:'flight',carrier,serviceNumber:null,departurePlace:null,arrivalPlace:null,departure:null,arrival:null,
  durationMinutes:null,connections:[],price:null,bookingUrl:null,note,evidence:[]});
 return {from,to,recommended:option('ناقل تجريبي أ'),alternatives:[option('ناقل تجريبي ب')],note};
}
function stay(city,start,end){
 if(!city||!start||!end||start>=end)return [];
 const hotel=(name,recommended)=>({name,address:null,area:null,room:null,pricePerNight:null,bookingUrl:null,note,evidence:[],recommended});
 return [{city,checkIn:start,checkOut:end,options:[hotel('مبيت تجريبي أ',true),hotel('مبيت تجريبي ب',false)],note}];
}
function schedule(context,date,city){
 const appointments=(context.ownedAppointments??[]).filter(a=>a.date===date);
 const rows=appointments.map(a=>({at:a.start,duration:a.durationMinutes,entry:entry(a.title,a.start,a.durationMinutes,place(a.place,city))}));
 const window=context.planning?.visitWindow??{start:540,end:1200};
 for(let at=window.start+30;at+90<=window.end;at+=15){
  if(rows.some(row=>at-15<row.at+row.duration&&at+75>row.at))continue;
  rows.push({at,duration:60,entry:entry('زيارة مرنة تجريبية',at,60,place('مكان اصطناعي',city))});break;
 }
 return rows.sort((a,b)=>a.at-b.at).map(row=>row.entry);
}
function syntheticDates(start,end,appointments){
 if(start===null||end===null)return [...new Set(appointments.map(a=>a.date))].sort((a,b)=>a.localeCompare(b));
 const count=(Date.parse(end)-Date.parse(start))/86400000+1;
 if(!Number.isInteger(count)||count<1)throw new Error('SYNTHETIC_DATES_INVALID');
 return Array.from({length:count},(_,i)=>new Date(Date.parse(start)+i*86400000).toISOString().slice(0,10));
}
export function syntheticTravelerAnswer(body){
 if(body.model!=='synthetic-only'||body.text?.format?.name!=='rihla_traveler_answer_v1')throw new Error('SYNTHETIC_MODEL_REQUIRED');
 const context=JSON.parse(body.input),city=label(context.destination),zone=context.planning?.zone??null;
 const start=context.startDate??null,end=context.endDate??null;
 const origin=endpoint(label(context.origin),context.originCountry??null,null);
 const back=endpoint(label(context.travelerScenario?.returnCity),null,null),destination=endpoint(city,context.destinationCountry??null,zone);
 const dates=syntheticDates(start,end,context.ownedAppointments??[]);
 const days=dates.map(date=>({date,city,zone,overnightCity:date<end?city:null,startPlace:null,endPlace:null,
  schedule:schedule(context,date,city),optionalIdeas:[],note}));
 const answer={question:null,overview:note,period:{startDate:start,endDate:end,reason:null},origin,returnCity:back,
  stops:destination?[{...destination,arrivalDate:start,departureDate:end}]:[],outbound:options(origin,destination),
  intercity:[],return:options(destination,back),lodging:stay(city,start,end),days,
  unresolved:['الأسعار والتوقيت الفعلي ومصادر البحث غير موجودة في الاختبار الاصطناعي.'],notes:[note]};
 return {id:'synthetic-only',status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(answer)}]}],
  usage:{input_tokens:100,input_tokens_details:{cached_tokens:0},output_tokens:200,output_tokens_details:{reasoning_tokens:0}}};
}
export async function syntheticTravelerAnswerTransport(body,callbacks){
 const result=syntheticTravelerAnswer(body);
 callbacks.onRawResponse(Buffer.from(JSON.stringify(result,null,2)),{httpStatus:200,providerRequestId:null});
 return result;
}
