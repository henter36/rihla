// Arabic, human-readable formatting. No raw ISO strings, ids or English enums reach the UI.
const WEEKDAYS=['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'];
const MONTHS=['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
const parse=d=>{const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d??''));if(!m)return null;const t=new Date(Date.UTC(+m[1],+m[2]-1,+m[3]));return t.getUTCMonth()===+m[2]-1?t:null;};
function dayDate(iso){const t=parse(iso);return t?`${WEEKDAYS[t.getUTCDay()]} ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]}`:null;}
function shortDate(iso){const t=parse(iso);return t?`${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]}`:null;}
function monthYear(iso){const t=parse(iso);return t?`${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`:null;}
function dateRange(a,b){
 const x=parse(a),y=parse(b);if(!x||!y)return null;
 if(x.getUTCFullYear()===y.getUTCFullYear()&&x.getUTCMonth()===y.getUTCMonth())return `${x.getUTCDate()} – ${y.getUTCDate()} ${MONTHS[x.getUTCMonth()]}`;
 return `${shortDate(a)} – ${shortDate(b)}`;
}
function daysBetween(a,b){const x=parse(a),y=parse(b);return x&&y?Math.round((y-x)/86400000):null;}
// Arabic number agreement for days.
function daysCount(n){
 if(!Number.isInteger(n)||n<0)return null;
 if(n===0)return 'اليوم';if(n===1)return 'يوم واحد';if(n===2)return 'يومان';
 if(n<=10)return `${n} أيام`;return `${n} يومًا`;
}
function inDays(n){
 if(!Number.isInteger(n)||n<0)return null;
 if(n===0)return 'اليوم';if(n===1)return 'غدًا';if(n===2)return 'بعد يومين';
 if(n<=10)return `بعد ${n} أيام`;return `بعد ${n} يومًا`;
}
function tripLength(a,b){const n=daysBetween(a,b);return n===null?null:daysCount(n+1);}
function clock(minute){if(!Number.isInteger(minute)||minute<0||minute>1440)return null;return `${String(Math.floor(minute/60)%24).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}`;}
function travelers(n){if(!Number.isInteger(n)||n<1)return null;if(n===1)return 'مسافر واحد';if(n===2)return 'مسافران';return n<=10?`${n} مسافرين`:`${n} مسافرًا`;}
module.exports={dayDate,shortDate,monthYear,dateRange,daysBetween,daysCount,inDays,tripLength,clock,travelers};
