// Conservative deterministic extraction from the model's cited numbered blocks.
// This is NOT an independent check of organizer pages. Unsupported formats
// remain unparsed; never infer a missing time, venue, season, or booking.
import { arabicPlain } from './research-calendar.mjs';
const dayNames=[
 /الأحد|الاحد|\bdiumenge(?:s)?\b|\bdomingo(?:s)?\b|\bsunday(?:s)?\b/i,
 /الاثنين|الإثنين|الاثنين|\bdilluns\b|\blunes\b|\bmonday(?:s)?\b/i,
 /الثلاثاء|\bdimarts\b|\bmartes\b|\btuesday(?:s)?\b/i,
 /الأربعاء|الاربعاء|\bdimecres\b|\bmi[eé]rcoles\b|\bwednesday(?:s)?\b/i,
 /الخميس|\bdijous\b|\bjueves\b|\bthursday(?:s)?\b/i,
 /الجمعة|\bdivendres\b|\bviernes\b|\bfriday(?:s)?\b/i,
 /السبت|\bdissabte(?:s)?\b|\bs[aá]bado(?:s)?\b|\bsaturday(?:s)?\b/i
];
const uncertain=/تقريبي|تقريبية|غير مؤكد|محتمل|عادة|مواسم سابقة|إصدارات موسم|غالب[اًًا]*|متوقع|قد |approx|expected|previous|possible/i;
const conflict=/أو بأوقات|حسب المكان|حسب الموقع|مواسم سابقة|استعراض سوق|إصدارات موسم|أو في |different venues|previous season/i;
const recurrence=/كل|أيام|ايام|يومي|أسبوعي|اسبوعي|\btots?\b|\bcada\b|\bevery\b|\bweekly\b/i;
const tidy=s=>s.trim().replace(/\s+/g,' ');
const validDay=s=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
// Find the first markdown citation boundary in a single forward scan.
// Do not restart an unbounded regex match at each whitespace character.
function beforeCitation(value){
 let start=-1;
 for(let i=0;i<value.length;i++){
  if(value[i]==='['&&value[i-1]==='('&&/\s/.test(value[i-2]??'')){start=i-1;continue;}
  if(value[i]!==']')continue;
  if(start>=0&&i>start+2&&value[i+1]==='(')return value.slice(0,start).trimEnd();
  start=-1;
 }
 return value;
}
export function extractNumberedBlock(segment){
 const block=segment?.excerpt;
 if(typeof block!=='string')return null;
 const header=block.split(/\r?\n/,1)[0];
 const match=/^[ \t]*(?:\*\*)?\d{1,2}[.)][ \t]+(.+?)[ \t]+—[ \t]+(.+?)[ \t]+—[ \t]+(.+)$/.exec(header);
 if(!match)return null;
 const name=tidy(match[1]),place=tidy(match[2]);
 if(!name||!place||name.length>240||place.length>300)return null;
 // Use the exact header substring as identity evidence, without copying
 // punctuation via an LLM. Keep independent activities in separate blocks.
 const identity=match[1]+' — '+match[2];
 const quote=header.includes(identity)?identity:header.slice(0,header.indexOf(match[3])).trim();
 const rawSchedule=beforeCitation(match[3]);
 const placeMarker=rawSchedule.startsWith('PLACE: ');
 const schedule=placeMarker?rawSchedule.slice('PLACE: '.length):rawSchedule;
 const rec= schedule.split(/[؛;.!؟]/).find(v=>recurrence.test(arabicPlain(v))&&dayNames.some(r=>r.test(arabicPlain(v))))??null;
 const weekdays=rec?dayNames.flatMap((r,i)=>r.test(arabicPlain(rec))?[i]:[]):[];
 const dateRange=schedule.match(/(\d{4}-\d{2}-\d{2})\s*(?:إلى|الى|حتى|–|—|to|al|a)\s*(\d{4}-\d{2}-\d{2})/i);
 const endOnly=schedule.match(/(?:حتى|until|fins al)\s+(\d{4}-\d{2}-\d{2})/i);
 const daily=schedule.match(/كل يوم|يومي[اًًا]*|\bevery day\b|\bdaily\b|\btots els dies\b/i);
 let scheduleType='unknown',date=null,dateFrom=null,dateTo=null,dateEvidence=null,recurrenceEvidence=null;
 if(dateRange&&validDay(dateRange[1])&&validDay(dateRange[2])&&dateRange[1]<=dateRange[2]){
  scheduleType='range';dateFrom=dateRange[1];dateTo=dateRange[2];dateEvidence=dateRange[0];
 }else if(endOnly&&validDay(endOnly[1])){scheduleType='range';dateTo=endOnly[1];dateEvidence=endOnly[0];}
 else if(weekdays.length){scheduleType='weekly';recurrenceEvidence=rec;}
 else if(daily){scheduleType='daily';recurrenceEvidence=daily[0];}
 else {
  // Explicit fixed event contract; never infer from a casual date mention.
  const fixed=/^FIXED\s+(\d{4}-\d{2}-\d{2})\s+((?:[01]\d|2[0-3]):[0-5]\d)\s*[-–—]\s*((?:[01]\d|2[0-3]):[0-5]\d)(?=$|\s|[؛;,.])/i.exec(schedule);
  if(fixed&&validDay(fixed[1])&&fixed[3]>fixed[2]&&!uncertain.test(schedule)&&!conflict.test(schedule)){scheduleType='fixed';date=fixed[1];dateEvidence=fixed[0];}
 }
 // Avoid treating a date of a recurring market as a fixed event.
 // Do not infer fixed-event semantics from an arbitrary date/time in text.
 const allHours=[...schedule.matchAll(/([01]\d|2[0-3]):([0-5]\d)\s*[-–—]\s*([01]\d|2[0-3]):([0-5]\d)/g)];
 let start=null,end=null,hoursEvidence=null;
 if(allHours.length===1&&!conflict.test(schedule)){
  const h=allHours[0],clause=schedule.split(/[؛;.!؟]/).find(t=>t.includes(h[0]))??h[0];
  // Retain uncertainty qualifiers rather than erasing them.
  if(!uncertain.test(clause)){start=h[1]+':'+h[2];end=h[3]+':'+h[4];hoursEvidence=clause.trim();}
 }
 const durations=[...block.matchAll(/(?:المدة(?:\s+المقترحة)?\s*[:：]?\s*(?:زيارة\s+)?|مدة الزيارة\s*[:：]?\s*|زيارة\s+)(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?\s*(?:دقيقة|دقائق|دقيقه|minutes?)/gi)];
 let visitMinutes=null,durationEvidence=null;
 if(durations.length===1){const d=durations[0],lo=Number(d[1]),hi=Number(d[2]??d[1]);if(lo>=10&&lo<=hi&&hi<=360){visitMinutes=lo;durationEvidence=d[0];}}
 const exclusion=schedule.match(/(?:مغلق|closed|tancat)\s+(\d{4}-\d{2}-\d{2})/i);
 const excludedDates=exclusion&&validDay(exclusion[1])?[exclusion[1]]:[];
 const descriptionLine=block.split(/\r?\n/).find(l=>/^\s*(?:وصف\/ملاءمة|وصف|Description)\s*[:：]/i.test(l));
 const description=descriptionLine?descriptionLine.replace(/^\s*(?:وصف\/ملاءمة|وصف|Description)\s*[:：]\s*/i,'').split(/\s+(?:المدة|مدة الزيارة|تكلفة|رابط الحجز)\s*[:：]?/)[0].split(/\s+\(\[[^\]]+\]\(/)[0].trim():name+' — '+place;
 return {evidenceId:segment.id,quote,name,place,kind:placeMarker&&scheduleType!=='fixed'?'place':'event',description:description.slice(0,1000)||name,date,start,end,priceText:null,bookingUrl:null,scheduleType,dateFrom,dateTo,weekdays,excludedDates,visitMinutes,dateEvidence,hoursEvidence,recurrenceEvidence,durationEvidence,exclusionsEvidence:exclusion?.[0]??null};
}
export function extractLocal(segments){
 const activities=[],unparsed=[];
 for(const s of segments){const a=extractNumberedBlock(s);if(a)activities.push(a);else unparsed.push(s.id);}
 return {activities,unparsed};
}
