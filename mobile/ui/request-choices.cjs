// Local suggestions only. Manual choices survive subsequent text edits.
const cities=['مدريد','إسطنبول','فيينا','باريس','لندن','برشلونة','جدة','الرياض','دبي','القاهرة','روما','طوكيو','أمستردام','ميلانو','أبها','العلا','نيس','كوالالمبور','بانكوك'];
const interests={culture:'متاحف',family:'أماكن أطفال',nature:'طبيعة',shopping:'تسوق',food:'مطاعم'};
const normal=text=>text.trim().replace(/[أإآ]/g,'ا').toLowerCase();
const search=value=>cities.filter(city=>normal(city).includes(normal(value))).slice(0,6);
function partySuggestion(text){
 if(text.includes('وحدي'))return 'وحدي';
 return text.includes('زوجان')?'زوجان':null;
}
function infer(form,preferences){
 const manual=form.manual??{};
 const text=normal(preferences).replace(/[٠-٩]/g,n=>'٠١٢٣٤٥٦٧٨٩'.indexOf(n));
 const next={...form,preferences};
 if(!manual.destination){
  const hits=cities.filter(city=>text.split(/[\s،,.!?]+/u).includes(normal(city)));
  next.destination=hits.length===1?hits[0]:form.initialDestination??'';
 }
 if(!manual.durationDays){
  const count=Number(/(?:^|\s)(\d+)\s*(?:ايام|يوما|يوم)/u.exec(text)?.[1]);
  next.durationDays=count>0&&count<=14?count:null;
 }
 if(!manual.interests)next.interests=Object.keys(interests).filter(key=>text.includes(normal(interests[key])));
 if(!manual.party){
  next.party=partySuggestion(text);
  next.partySelected=Boolean(next.party);
  next.adults=next.party==='زوجان'?2:1;
 }
 return next;
}
function manual(form,key,value){
 return {...form,...value,manual:{...form.manual,[key]:true}};
}
function forSubmission(form,zone){
 const next={...form,appointmentZone:form.appointmentZone||zone||undefined};
 const ages=(form.ages??[]).slice(0,form.children);
 const extras=[];
 if(form.month)extras.push('شهر السفر المطلوب '+form.month);
 if(form.flightNote?.trim())extras.push('طيران محجوز · '+form.flightNote.trim());
 if(form.hotelNote?.trim())extras.push('فندق محجوز · '+form.hotelNote.trim());
 if(form.suggestCity&&!form.destination)extras.push('اقترح وجهة مناسبة');
 if(form.party==='أصدقاء')extras.push('رحلة أصدقاء');
 if(form.children&&ages.length===form.children&&ages.every(age=>Number.isInteger(age)))next.childAges=ages;
 else if(form.children){
  delete next.childAges;
  ages.forEach((age,i)=>{if(Number.isInteger(age))extras.push('عمر الطفل '+(i+1)+' · '+age+' سنة')});
 }
 next.preferences=[form.preferences,...extras].filter(Boolean).join('\n');
 return next;
}
module.exports={infer,manual,search,interests,forSubmission};
