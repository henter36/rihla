// Suggestions never replace the original prose. Do not guess a year or a family size.
const months=['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
const plain=s=>s.replace(/[أإآ]/g,'ا');
const durations=new Map([['ثلاثة',3],['اربعة',4],['خمسة',5],['ستة',6],['سبعة',7],['ثمانية',8],['تسعة',9],['عشرة',10]]);
const offsets=new Set(['بعد','قبل','خلال','منذ']);
const stayWords=new Map([['يومين',2],['يومان',2],['اسبوع',7],['اسبوعا',7],['اسبوعين',14],['اسبوعان',14]]);
const dayUnits=new Set(['ايام','يوما','يوم']);
const connectors=new Set(['الى','حتى','و','-','–','—']);
function stayLength(count,next){
 if(stayWords.has(count))return stayWords.get(count);
 if(count==='يوم'&&next==='واحد')return 1;
 const joined=/^(\d{1,2})(?:ايام|يوما|يوم)$/u.exec(count);
 if(joined)return Number(joined[1]);
 if(!dayUnits.has(next))return null;
 return durations.get(count)??(/^\d+$/u.test(count)?Number(count):null);
}
const qualifiers=new Set(['او','ليس','لا','مو','غير','بعدها','بدون','دون','مرور']);
const quantity=word=>word==='يوم'||durations.has(word)||/^\d+$/u.test(word);
function uncertainLength(words,index,word){
 const previous=words[index-1];
 const next=words[index+1];
 const hasUnit=dayUnits.has(next)||next==='واحد';
 const start=index+(hasUnit?2:1);
 const after=words[start];
 const suffix=words.slice(start,start+2).join(' ');
 if(qualifiers.has(previous)||['حوالي','قرابة','تقريبا'].includes(previous))return true;
 if(previous==='من'&&['اقل','اكثر'].includes(words[index-2]))return true;
 if(['او','الا','تقريبا','ونصف','ونص','وربع'].includes(after))return true;
 if(['على الاقل','على الاكثر','بحد اقصى','بحد ادنى','و نصف','و نص'].includes(suffix))return true;
 return connectors.has(previous)&&quantity(words[index-2])||word.startsWith('و')&&quantity(previous);
}
function duration(text){
 const words=text.replace(/[-–—]/gu,' $& ').split(/\s+/);
 let days=null;
 for(const [index,word] of words.entries()){
  const previous=words[index-1];
  if(offsets.has(previous?.replace(/^و/u,'')))continue;
  const count=word.replace(/^و/u,'').replace(/^ل(?=اسبوع|يوم|\d)/u,'');
  const length=stayLength(count,words[index+1]);
  if(length===null)continue;
  // A range or separate stays belong in the prose, not a single binding trip duration.
  if(days!==null||length<1||length>14)return null;
  if(uncertainLength(words,index,word))return null;
  days=length;
 }
 return days;
}
function when(text){
 const words=text.split(/\s+/);
 const found=months.filter(name=>words.includes(plain(name)));
 if(found.length!==1)return {};
 const name=found[0],month=months.indexOf(name)+1,index=words.indexOf(plain(name));
 const year=words[index+1];
 const explicit=/^20\d\d$/.test(year);
 const before=words.slice(0,index).join(' ');
 const range=/(?:^| )(\d{1,2}) *(?:الى|حتى|[-–]|ل) *(\d{1,2})$/u.exec(before);
 if(!range)return {writtenWhen:explicit?name+' '+year:name};
 const from=Number(range[1]),to=Number(range[2]);
 if(from<1||to<from||to>new Date(Date.UTC(explicit?Number(year):2000,month,0)).getUTCDate())return {};
 if(!explicit)return {tentative:{month,from,to},writtenWhen:from+'–'+to+' '+name+' · السنة غير محددة'};
 return {tentative:{month,from,to,year:Number(year)},writtenWhen:from+'–'+to+' '+name+' '+year+' · من النص، غير مؤكد'};
}
const dual=new Set('طفلين طفلان طفلتين طفلتان ولدين ولدان بنتين بنتان ابنين ابنان ابنتين ابنتان'.split(' '));
const single=new Set('طفل طفلة طفلي طفلتي ابني ابنتي ولدي بنتي'.split(' '));
const children=new Set([...dual,...single,...'اطفال اطفالي اطفالنا اولاد اولادي اولادنا ابنائي بناتي'.split(' ')]);
function childWords(text){
 return text.split(/\s+/).map(word=>children.has(word)?word:word.replace(/^(?:وال|ال|و)/u,'')).filter(word=>children.has(word));
}
function companions(text){
 return text.replace(/(?:^|\s)و?(?:بلا|بدون|دون|غير|لا)\s+(?:ال)?(?:اطفال|اولاد|عائلة|اصدقاء|اصدقائي|زوجتي|زوجي)(?=\s|$)/gu,' ');
}
// This is a suggestion only. Never send the proposed ages or counts before confirmation.
function familyHint(text,mentions){
 if(mentions.length!==1)return null;
 const count=dual.has(mentions[0])?2:Number(single.has(mentions[0]));
 const ageText=text.split(/(?:^|\s)(?:اعمارهم|اعمارهما|عمرهما|عمره|عمرها)\s+/u);
 if(ageText.length!==2)return null;
 const words=ageText[1].trim().split(/\s+/u);
 if(['سنة','سنوات','سنين'].includes(words.at(-1)))words.pop();
 const years=words.join(' ');
 const match=/^(\d{1,2})(?:\s*و\s*(\d{1,2}))?$/u.exec(years);
 if(!match)return null;
 const ages=match.slice(1).filter(Boolean).map(Number);
 if(ages.length!==count||ages.some(age=>age>17))return null;
 return {adults:/زوجتي|زوجي|زوجان/.test(text)?2:1,children:count,ages};
}
function party(text,mentions){
 if(mentions.length||/عائل|عيل|اسرت|اطفال|اولاد/.test(text))return 'عائلة';
 if(/زوجتي|زوجي|زوجان/.test(text))return 'زوجان';
 if(/اصدقاء|اصدقائي|اصحاب/.test(text))return 'أصدقاء';
 return /وحدي|لحالي/.test(text)?'وحدي':null;
}
function cleanWords(text){
 return text.replace(/[،,.!?؟؛]/g,' ').replace(/[ً-ْ]/g,'');
}
function suggestions(text,manual){
 const clean=cleanWords(text);
 const negative=/(?:^|\s)و?(?:بدون|دون|بلا|لا|ما|مو|غير|ليس|تجنب|استبعد|مابي|مابغى|ممنوع)(?:\s|$)/u.test(clean);
 const result={};
 if(!manual.when)Object.assign(result,{tentative:null,writtenWhen:null,startDate:undefined,lastDate:undefined,days:null,when:null},when(clean));
 if(!manual.durationDays)result.durationHint=duration(cleanWords(text.replace(/(\d)[.,](?=\d)/gu,'$1٫')));
 if(!manual.party){
  const group=companions(clean);
  const mentions=childWords(group);
  result.party=party(group,mentions);
  result.familyHint=result.party==='عائلة'?familyHint(group,mentions):null;
  // Prose may mention companions the local suggestion did not recognize.
  result.partySelected=false;
  result.adults=result.party==='زوجان'?2:1;
 }
 if(!manual.interests)result.interests=negative?[]:likes(clean);
 if(!manual.pace&&!manual.wholePace)result.wholePace=!negative&&/هدوء|هادئ|هادء/.test(clean)?'calm':null;
 return result;
}
function likes(text){
 const tests={culture:/متاحف|متحف/,nature:/طبيع|جبال|بحر/,shopping:/تسوق|اسواق/,food:/مطعم|مطاعم/,family:/اماكن اطفال/};
 return Object.keys(tests).filter(key=>tests[key].test(text));
}
// This is a calendar cursor only. No candidate is sent before explicit confirmation.
function nextRange(hint,today){
 if(!hint)return null;
 const {month,from,to}=hint;
 const firstYear=hint.year??Number(today.slice(0,4));
 const lastYear=hint.year??(firstYear+8);
 for(let year=firstYear;year<=lastYear;year++){
  const date=day=>new Date(Date.UTC(year,month-1,day)).toISOString().slice(0,10);
  const start=date(from),end=date(to);
  if(start>=today&&Number(end.slice(5,7))===month)return {start,end};
 }
 return null;
}
module.exports={suggestions,nextRange};
