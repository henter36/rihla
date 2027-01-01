// Local suggestions only. Manual choices survive subsequent text edits.
const cities=['مدريد','إسطنبول','فيينا','باريس','لندن','برشلونة','جدة','الرياض','دبي','القاهرة','روما','طوكيو','أمستردام','ميلانو','أبها','العلا','نيس','كوالالمبور','بانكوك'];
const interests={culture:'متاحف',family:'أماكن أطفال',nature:'طبيعة',shopping:'تسوق',food:'مطاعم'};
const normal=text=>text.trim().replace(/[أإآ]/g,'ا').toLowerCase();
const search=value=>cities.filter(city=>normal(city).includes(normal(value))).slice(0,6);
const {suggestions}=require('./written-trip.cjs');
const known=new Map(cities.map(city=>[normal(city),city]));
function destinationHint(words,hits){
 if(hits.length!==1)return null;
 const index=words.indexOf(normal(hits[0]));
 const before=words.slice(0,index);
 if(before.some(word=>['لا','ولا','ما','مو','ليس','غير','بدون','باستثناء','عدا','ساكن','ساكنة','اسكن','نسكن','سكني','اقيم','نقيم','مقيم','مقيمة','اعيش','نعيش'].includes(word)))return null;
 const intent=['في','الى','ابغى','اريد','اسافر','نسافر','زيارة','ازور','نزور','رحلة','وجهتي'];
 return index===0||intent.includes(words[index-1])?hits[0]:null;
}
function confirmDestination(form){
 if(!form.destinationHint||form.manual?.destination)return form;
 return manual(form,'destination',{destination:form.destinationHint,suggestCity:false,appointmentZone:''});
}
function writtenDeparture(words){
 return words.some((word,i)=>
  (word==='من'&&['مدينة','مطار'].includes(words[i+1]))||
  (['نغادر','اغادر','ننطلق','انطلق'].includes(word)&&known.has(words[i+1])));
}
function routeFields(text,form,manual){
 const words=text.split(/[\s،,.!?؟؛]+/u);
 const hits=words.map(word=>known.get(word)).filter(Boolean);
 const from=words.findIndex((word,i)=>word==='من'&&(known.has(words[i+1])||
  (words[i+2]==='الى'&&known.has(words[i+3])&&/^\p{L}+$/u.test(words[i+1]))));
 const departure=from>=0||writtenDeparture(words);
 const fields={routeHint:null,destinationHint:null};
 if(!manual.destination){
  fields.destination=form.initialDestination??'';
  if(!departure)fields.destinationHint=destinationHint(words,hits);
 }
 if(!departure||manual.origin)return fields;
 fields.origin='';
 fields.originCountry='';
 if(from>=0&&!manual.destination)fields.routeHint=routePair(words,from,hits);
 return fields;
}
function routePair(words,i,hits){
 const origin=known.get(words[i+1]),destination=known.get(words[i+3]);
 if(!origin||!destination||origin===destination||hits.length!==2)return null;
 if(words[i+2]!=='الى'||words.lastIndexOf('الى')!==i+2)return null;
 if(words.some(word=>['لا','ليس','بدون','غير','ما','مو','ولا','او','ثم'].includes(word)))return null;
 return {origin,destination};
}
function confirmRoute(form){
 if(!form.routeHint||form.manual?.origin||form.manual?.destination)return form;
 return {...form,...form.routeHint,originCountry:'',suggestCity:false,appointmentZone:'',
  routeHint:null,manual:{...form.manual,origin:true,destination:true}};
}
function infer(form,preferences){
 const manual=form.manual??{};
 const text=normal(preferences).replace(/[٠-٩]/g,n=>'٠١٢٣٤٥٦٧٨٩'.indexOf(n));
 const hints=suggestions(text,manual);
 return {...form,preferences,...routeFields(text,form,manual),...hints,paceFromText:Boolean(hints.wholePace)};
}
function manual(form,key,value){
 const reset=key==='origin'||key==='destination'?{routeHint:null}:{};
 if(key==='destination')reset.destinationHint=null;
 if(key==='origin')reset.originCountry='';
 return {...form,...reset,...value,manual:{...form.manual,[key]:true}};
}
function bookingChoices(form){
 // Older drafts can have notes without a separate selection.
 if(Array.isArray(form.booked))return form.booked;
 return [form.flightNote?.trim()&&'طيران',form.hotelNote?.trim()&&'فندق',form.fixed?.length&&'موعد ثابت'].filter(Boolean);
}
function bookingSummary(form){
 const choices=bookingChoices(form);
 const labels=[];
 if(form.fixed?.length)labels.push('موعد ثابت · '+form.fixed.length);
 if(choices.includes('طيران')&&form.flightNote?.trim())labels.push('طيران');
 if(choices.includes('فندق')&&form.hotelNote?.trim())labels.push('فندق');
 return labels.join('، ');
}
function forSubmission(form,zone){
 const next={...form,appointmentZone:form.appointmentZone||zone||undefined};
 // A prose hint may highlight هدوء, but only a deliberate pace choice sets a numeric limit.
 if(form.paceFromText&&!form.manual?.pace&&!form.manual?.wholePace)delete next.wholePace;
 delete next.paceFromText;
 const ages=(form.ages??[]).slice(0,form.children);
 const extras=[];
 const choices=bookingChoices(form);
 if(!choices.includes('طيران'))delete next.flightNote;
 if(!choices.includes('فندق'))delete next.hotelNote;
 if(form.month)extras.push('شهر السفر المطلوب '+form.month);
 if(next.flightNote?.trim())extras.push('طيران محجوز · '+next.flightNote.trim());
 if(next.hotelNote?.trim())extras.push('فندق محجوز · '+next.hotelNote.trim());
 if(form.suggestCity&&!form.destination)extras.push('اقترح وجهة مناسبة');
 if(form.partySelected&&form.party==='أصدقاء')extras.push('رحلة أصدقاء');
 if(form.children&&ages.length===form.children&&ages.every(age=>Number.isInteger(age)))next.childAges=ages;
 else if(form.children){
  delete next.childAges;
  ages.forEach((age,i)=>{if(Number.isInteger(age))extras.push('عمر الطفل '+(i+1)+' · '+age+' سنة')});
 }
 next.preferences=[form.preferences,...extras].filter(Boolean).join('\n');
 return next;
}
module.exports={bookingChoices,bookingSummary,confirmDestination,confirmRoute,infer,manual,search,interests,forSubmission};
