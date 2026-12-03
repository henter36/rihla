// All inputs are cited model text, not independently verified organizer data.
const clean=s=>typeof s==='string'?s.trim().replace(/\s+/g,' '):'';
const contains=(a,b)=>!!clean(b)&&clean(a).includes(clean(b));
export const iso=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
export const minute=s=>typeof s==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s)?Number(s.slice(0,2))*60+Number(s.slice(3)):null;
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
 const weekdays=Array.isArray(x.weekdays)&&recurrenceEvidence&&recurrence.test(recurrenceEvidence)?[...new Set(x.weekdays.filter(d=>Number.isInteger(d)&&d>=0&&d<=6&&names[d].test(recurrenceEvidence)))]:[];
 const exclusionsEvidence=witness(block,x.exclusionsEvidence);
 const excludedDates=Array.isArray(x.excludedDates)&&exclusionsEvidence&&exception.test(exclusionsEvidence)?[...new Set(x.excludedDates.filter(d=>iso(d)&&contains(exclusionsEvidence,d)))]:[];
 // Any closure language is a reason to keep a flexible schedule out of the
 // timeline until independently reviewed. Listed exclusions are still visible.
 const exceptionCheckPending=exception.test(block);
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
 if(exclusionsEvidence)fieldEvidence.exclusions=exclusionsEvidence;
 if(!dates.length)warnings.push('DATE_OR_RECURRENCE_UNCONFIRMED');
 if(!validHours)warnings.push('HOURS_UNCONFIRMED');
 if(duration===null)warnings.push('VISIT_DURATION_UNCONFIRMED');
 if(exceptionCheckPending)warnings.push('EXCEPTIONS_REQUIRE_REVIEW');
 if(type==='weekly'||type==='daily')warnings.push('RECURRENCE_REQUIRES_CURRENT_DATE_CHECK');
 if(uncertainty.test([dateEvidence,hoursEvidence,recurrenceEvidence].filter(Boolean).join(' ')))warnings.push('SCHEDULE_TEXT_UNCERTAIN');
 return {outside,calendar:{type,date,dateFrom:from,dateTo:to,weekdays,excludedDates,eligibleDates:dates,openingStart:validHours?start:null,openingEnd:validHours?end:null,visitMinutes:duration,visitDurationBasis:type==='fixed'?'event_interval':'model_visit_estimate',exceptionCheckPending,warnings,fieldEvidence}};
}
export function placeFlexible(card,days){
 const c=card.calendar;
 if(!c||!['range','weekly','daily'].includes(c.type)||!c.eligibleDates.length||!c.visitMinutes||!c.openingStart||!c.openingEnd||c.exceptionCheckPending||c.warnings.includes('SCHEDULE_TEXT_UNCERTAIN'))return false;
 const candidates=days.filter(d=>c.eligibleDates.includes(d.date)).sort((a,b)=>a.activities.reduce((n,x)=>n+x.duration,0)-b.activities.reduce((n,x)=>n+x.duration,0)||a.date.localeCompare(b.date));
 for(const d of candidates){
  const earliest=Math.max(d.start,minute(c.openingStart)),latest=Math.min(d.end,minute(c.openingEnd));
  let start=earliest;
  for(const a of [...d.activities].sort((a,b)=>a.start-b.start)){
   if(start+c.visitMinutes<=a.start)break;
   if(start<a.start+a.duration)start=a.start+a.duration;
  }
  if(start+c.visitMinutes>latest)continue;
  d.activities.push({id:card.id,title:card.name,place:card.place,start,duration:c.visitMinutes,earliest,latest,fixed:false});
  d.activities.sort((a,b)=>a.start-b.start);return true;
 }
 return false;
}
