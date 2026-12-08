// All inputs are cited model text, not independently verified organizer data.
// ISO date ordering is ordinal, independent of the host locale.
export function compareIsoDates(a,b){
 if(a===b){return 0}
 return a<b?-1:1;
}
const clean=s=>typeof s==='string'?s.trim().replace(/\s+/g,' '):'';
const contains=(a,b)=>!!clean(b)&&clean(a).includes(clean(b));
export const iso=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
export const minute=s=>typeof s==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s)?Number(s.slice(0,2))*60+Number(s.slice(3)):null;

// Normalize only Arabic vocalization for language matching. Original evidence
// is retained unchanged; this is not a relaxation of literal source identity.
export const arabicPlain=s=>typeof s==='string'?s.replace(/[\u064B-\u065F\u0670\u0640]/g,''):'';
// A short date is usable only if it maps to exactly one day in the explicitly
// stated season. No guessing years from today's date, or treating shortened
// hours ("يغلق عند") as all-day closures.
export function closureDates(text,from,to){
 const found=new Set(),evidence=[];
 const source=typeof text==='string'?text:'';
 const span=iso(from)&&iso(to)&&from<=to&&Date.parse(to)-Date.parse(from)<=366*86400000;
 const resolve=(day,month,year)=>{
  if(year){const d=String(year).padStart(4,'0')+'-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0');return iso(d)&&(!span||(d>=from&&d<=to))?d:null;}
  if(!span)return null;
  const matches=[];
  for(let y=Number(from.slice(0,4));y<=Number(to.slice(0,4));y++){
   const d=y+'-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0');
   if(iso(d)&&d>=from&&d<=to)matches.push(d);
  }
  return matches.length===1?matches[0]:null;
 };
 const token=String.raw`(?:\d{4}-\d{2}-\d{2}|(?:\d{1,2}\s*[,،]\s*)*\d{1,2}\/\d{1,2}(?:\/\d{4})?)`;
 const pattern=new RegExp('(?:مغلق(?:ة)?|closed|tancat|cerrado)\\s+(?:في\\s+)?('+token+'(?:\\s*(?:و|and|i|y|[,،])\\s*'+token+')*)','giu');
 for(const m of source.matchAll(pattern)){
  let usable=false;
  for(const t of m[1].matchAll(new RegExp(token,'g'))){
   if(iso(t[0])){if(!span||(t[0]>=from&&t[0]<=to)){found.add(t[0]);usable=true;}continue;}
   const [days,month,year]=t[0].split('/');
   for(const dd of days.split(/[,،]/)){
    const d=resolve(Number(dd.trim()),Number(month),year?Number(year):null);
    if(d){found.add(d);usable=true;}
   }
  }
  if(usable)evidence.push(m[0]);
 }
 return {dates:[...found].sort(compareIsoDates),evidence};
}

const names=[
 /الأحد|الاحد|\bdiumenge(?:s)?\b|\bdomingo(?:s)?\b|\bsunday(?:s)?\b/i,
 /الاثنين|الإثنين|الاثنين|\bdilluns\b|\blunes\b|\bmonday(?:s)?\b/i,
 /الثلاثاء|\bdimarts\b|\bmartes\b|\btuesday(?:s)?\b/i,
 /الأربعاء|الاربعاء|\bdimecres\b|\bmi[eé]rcoles\b|\bwednesday(?:s)?\b/i,
 /الخميس|\bdijous\b|\bjueves\b|\bthursday(?:s)?\b/i,
 /الجمعة|\bdivendres\b|\bviernes\b|\bfriday(?:s)?\b/i,
 /السبت|\bdissabte(?:s)?\b|\bs[aá]bado(?:s)?\b|\bsaturday(?:s)?\b/i
];
const recurrence=/كل|أيام|ايام|يومي|أسبوعي|اسبوعي|\btots?\b|\bcada\b|\bsemanal\b|\bevery\b|\bweekly\b|\bdaily\b/i;
const daily=/كل يوم|يومي[اًًا]*|\bcada d[ií]a\b|\btots els dies\b|\bdaily\b|\bevery day\b/i;
const exception=/مغلق|إغلاق|اغلاق|استثناء|تغييرات|يغلق|عطلات|عطلة|tancat|tanca\b|cerrado|excepto|closed|closure|exceptions?|holiday/i;
const uncertainty=/متوقع|تقريبي|تقريبية|محتمل|قد |عادة|غير مؤكد|سابق[ةه]?|غالب[اًًا]*|depends|expected|approx|previous|typically|possible/i;
function witness(block,q){return typeof q==='string'&&q.length<=1800&&contains(block,q)?clean(q):null;}
export function daysIn(input){const out=[];for(let t=Date.parse(input.startDate);t<=Date.parse(input.endDate)&&out.length<45;t+=86400000)out.push(new Date(t).toISOString().slice(0,10));return out;}
export function normalizeCalendar(x,block,input){
 const warnings=[],fieldEvidence={};
 const type=['fixed','range','weekly','daily','unknown'].includes(x.scheduleType)?x.scheduleType:(x.kind==='event'?'fixed':'unknown');
 const dateEvidence=witness(block,x.dateEvidence)||(!x.scheduleType?witness(block,x.quote):null);
 const hoursEvidence=witness(block,x.hoursEvidence)||(!x.scheduleType?witness(block,x.quote):null);
 const recurrenceEvidence=witness(block,x.recurrenceEvidence);
 const durationEvidence=witness(block,x.durationEvidence);
 const date=iso(x.date)&&contains(dateEvidence,x.date)?x.date:null;
 const from=iso(x.dateFrom)&&contains(dateEvidence,x.dateFrom)?x.dateFrom:null;
 const to=iso(x.dateTo)&&contains(dateEvidence,x.dateTo)?x.dateTo:null;
 const start=minute(x.start)!==null&&contains(hoursEvidence,x.start)?x.start:null;
 const end=minute(x.end)!==null&&contains(hoursEvidence,x.end)?x.end:null;
 const validHours=start!==null&&end!==null&&minute(end)>minute(start);
 const weekdays=Array.isArray(x.weekdays)&&recurrenceEvidence&&recurrence.test(arabicPlain(recurrenceEvidence))?[...new Set(x.weekdays.filter(d=>Number.isInteger(d)&&d>=0&&d<=6&&names[d].test(arabicPlain(recurrenceEvidence))))]:[];
 const exclusionsEvidence=witness(block,x.exclusionsEvidence);
 const closures=closureDates(block,from,to);
 const explicit=Array.isArray(x.excludedDates)&&exclusionsEvidence&&exception.test(exclusionsEvidence)?x.excludedDates.filter(d=>iso(d)&&contains(exclusionsEvidence,d)):[];
 const excludedDates=[...new Set([...explicit,...closures.dates])].sort(compareIsoDates);
 // Any closure language is a reason to keep a flexible schedule out of the
 // timeline until independently reviewed. Listed exclusions are still visible.
 const exceptionCheckPending=exception.test(arabicPlain(block));
 let dates=[];
 if(type==='fixed'&&date)dates=[date];
 if(type==='range'&&from&&to&&from<=to)dates=daysIn(input).filter(d=>d>=from&&d<=to);
 if(type==='weekly'&&weekdays.length)dates=daysIn(input).filter(d=>weekdays.includes(new Date(d+'T12:00:00Z').getUTCDay()));
 if(type==='daily'&&recurrenceEvidence&&daily.test(recurrenceEvidence))dates=daysIn(input);
 if((type==='weekly'||type==='daily')&&(from||to))dates=dates.filter(d=>(!from||d>=from)&&(!to||d<=to));
 const outside=(type==='fixed'&&date&&(date<input.startDate||date>input.endDate))||(type==='range'&&from&&to&&from<=to&&(to<input.startDate||from>input.endDate))||((type==='weekly'||type==='daily')&&(from&&from>input.endDate||to&&to<input.startDate));
 dates=dates.filter(d=>d>=input.startDate&&d<=input.endDate&&!excludedDates.includes(d));
 let duration=null;
 if(type==='fixed'&&validHours)duration=minute(end)-minute(start);
 else if(durationEvidence&&Number.isInteger(x.visitMinutes)&&x.visitMinutes>=10&&x.visitMinutes<=360&&/دقيقة|دقائق|دقيقه|دق[.]|\bmin(?:ute|utes|uts|utos)?s?\b/i.test(durationEvidence)){
  const nums=Array.from(durationEvidence.matchAll(/\d+/g),m=>Number(m[0]));
  // Only accept a stated estimate or an explicit range, not an invented duration.
  if(nums.includes(x.visitMinutes)||(nums.length===2&&/[-–—]/.test(durationEvidence)&&x.visitMinutes>=nums[0]&&x.visitMinutes<=nums[1]))duration=x.visitMinutes;
 }
 if(dateEvidence)fieldEvidence.date=dateEvidence;
 if(hoursEvidence)fieldEvidence.hours=hoursEvidence;
 if(recurrenceEvidence)fieldEvidence.recurrence=recurrenceEvidence;
 if(durationEvidence)fieldEvidence.duration=durationEvidence;
 if(exclusionsEvidence||closures.evidence.length)fieldEvidence.exclusions=exclusionsEvidence??closures.evidence.join(' ؛ ');
 if(!dates.length)warnings.push('DATE_OR_RECURRENCE_UNCONFIRMED');
 if(!validHours)warnings.push('HOURS_UNCONFIRMED');
 if(duration===null)warnings.push('VISIT_DURATION_UNCONFIRMED');
 if(exceptionCheckPending)warnings.push('EXCEPTIONS_REQUIRE_REVIEW');
 if(type==='weekly'||type==='daily')warnings.push('RECURRENCE_REQUIRES_CURRENT_DATE_CHECK');
 if(uncertainty.test([dateEvidence,hoursEvidence,recurrenceEvidence].filter(Boolean).join(' ')))warnings.push('SCHEDULE_TEXT_UNCERTAIN');
 return {outside,calendar:{type,date,dateFrom:from,dateTo:to,weekdays,excludedDates,eligibleDates:dates,openingStart:validHours?start:null,openingEnd:validHours?end:null,visitMinutes:duration,visitDurationBasis:type==='fixed'?'event_interval':'model_visit_estimate',exceptionCheckPending,warnings,fieldEvidence}};
}
export function placeFlexible(card,days,{gapMinutes=0,canPlace=()=>true}={}){
 const c=card.calendar;
 if(!c||!['range','weekly','daily'].includes(c.type)||!c.eligibleDates.length||!c.visitMinutes||!c.openingStart||!c.openingEnd||c.exceptionCheckPending||c.warnings.includes('SCHEDULE_TEXT_UNCERTAIN'))return false;
 const candidates=days.filter(d=>c.eligibleDates.includes(d.date)).sort((a,b)=>a.activities.reduce((n,x)=>n+x.duration,0)-b.activities.reduce((n,x)=>n+x.duration,0)||a.date.localeCompare(b.date));
 for(const d of candidates){
  const window=c.dateWindows?.[d.date];
  if(c.dateWindows&&!window)continue;
  const earliest=Math.max(d.start,minute(window?.start??c.openingStart)),latest=Math.min(d.end,minute(window?.end??c.openingEnd));
  let start=earliest;
  for(const a of [...d.activities].sort((a,b)=>a.start-b.start)){
   if(start+c.visitMinutes+gapMinutes<=a.start)break;
   if(start<a.start+a.duration+gapMinutes)start=a.start+a.duration+gapMinutes;
  }
  if(start+c.visitMinutes>latest||!canPlace(d,card,{start,duration:c.visitMinutes}))continue;
  d.activities.push({id:card.id,title:card.name,place:card.place,start,duration:c.visitMinutes,earliest,latest,fixed:false});
  d.activities.sort((a,b)=>a.start-b.start);return true;
 }
 return false;
}
