import {tripMetadata} from './trip-metadata.mjs';
import { normalizeActivityPreferences } from './research-activity-preferences.mjs';
export function assert(ok,message='بيانات غير صالحة'){if(!ok)throw Object.assign(new Error(message),{status:400});}
export const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
export const str=(x,max=500)=>typeof x==='string'&&x.trim().length>0&&x.length<=max;
export const integer=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max;
const modes=['car','walk','transit','taxi'];
function activity(a){assert(obj(a)&&str(a.id)&&str(a.title)&&str(a.place)&&integer(a.start,0,1439)&&integer(a.duration,1,1440)&&a.start+a.duration<=1440);assert(a.earliest===undefined||integer(a.earliest,0,1440));assert(a.latest===undefined||integer(a.latest,0,1440));assert(!a.bookingKey&&!a.bookingEvidence&&!a.completed,'الإنشاء لا يستورد تأكيدًا أو نشاطًا مكتملًا');assert(a.fixed===undefined||typeof a.fixed==='boolean');return {id:a.id,title:a.title,place:a.place,start:a.start,duration:a.duration,...(a.earliest!==undefined?{earliest:a.earliest}:{}),...(a.latest!==undefined?{latest:a.latest}:{}),...(a.fixed?{fixed:true}:{})};}
function inputDay(d) {
  assert(obj(d)&&str(d.id)&&/^\d{4}-\d{2}-\d{2}$/.test(d.date)&&!Number.isNaN(Date.parse(d.date))&&new Date(d.date).toISOString().slice(0,10)===d.date&&str(d.zone)&&str(d.startPlace)&&str(d.endPlace)&&integer(d.start,0,1439)&&integer(d.end,d.start+1,1440)&&modes.includes(d.mode)&&Array.isArray(d.activities)&&d.activities.length<=40);
  try {
    new Intl.DateTimeFormat('en',{timeZone:d.zone});
  } catch {
    assert(false,'منطقة زمنية غير صالحة');
  }
  return {id:d.id,date:d.date,zone:d.zone,startPlace:d.startPlace,endPlace:d.endPlace,start:d.start,end:d.end,mode:d.mode,activities:d.activities.map(activity)};
}
export function newTrip(b,id) {
  assert(obj(b)&&Array.isArray(b.days)&&integer(b.days.length,1,45));
  const days=b.days.map(inputDay);
  assert(new Set(days.map(d=>d.id)).size===days.length&&days.every((d,i)=>!i||d.date>days[i-1].date),'أيام مكررة أو غير مرتبة');
  const activityIds=days.flatMap(d=>d.activities.map(a=>a.id));
  assert(new Set(activityIds).size===activityIds.length,'معرف نشاط مكرر');
  assert(!b.routes||b.routes.length===0,'لا يمكن اعتماد مسارات من العميل');
  assert(b.destination===undefined||str(b.destination,200),'وجهة غير صالحة');
  const trip={id,revision:1,days,routes:[],...tripMetadata(b)};
  if (b.destination!==undefined) {
    trip.destination=b.destination.trim();
  }
  return trip;
}
export function edit(b){assert(obj(b)&&str(b.day));if(b.kind==='delay'){assert(integer(b.minutes,0,1440));return {kind:b.kind,day:b.day,minutes:b.minutes}}if(b.kind==='remove'){assert(str(b.id));return {kind:b.kind,day:b.day,id:b.id}}if(b.kind==='replace'){assert(str(b.id));return {kind:b.kind,day:b.day,id:b.id,activity:activity(b.activity)}}if(b.kind==='endPlace'){assert(str(b.place));return {kind:b.kind,day:b.day,place:b.place}}assert(false,'نوع تعديل غير مدعوم');}
export function booking(b){assert(obj(b)&&['provider','reference','day','title','place'].every(k=>str(b[k]))&&integer(b.start,0,1439)&&integer(b.duration,1,1440)&&b.start+b.duration<=1440&&b.status==='confirmed');return {provider:b.provider,reference:b.reference,day:b.day,title:b.title,place:b.place,start:b.start,duration:b.duration,status:'confirmed',evidence:'user'};}
export function research(b){assert(obj(b)&&str(b.destination,200)&&str(b.startDate,10)&&str(b.endDate,10)&&/^\d{4}-\d{2}-\d{2}$/.test(b.startDate)&&/^\d{4}-\d{2}-\d{2}$/.test(b.endDate)&&[b.startDate,b.endDate].every(x=>!Number.isNaN(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x)&&b.endDate>=b.startDate&&str(b.preferences,2000));return {destination:b.destination,startDate:b.startDate,endDate:b.endDate,preferences:b.preferences,...(b.activityPreferences!=null?{activityPreferences:normalizeActivityPreferences(b.activityPreferences)}:{})};}
export function route(b){
 assert(obj(b)&&str(b.originPlaceId,256)&&str(b.destinationPlaceId,256)&&['car','walk','transit'].includes(b.mode));
 if(b.departureTime!==undefined){
  assert(str(b.departureTime,40)&&/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:\d{2})$/.test(b.departureTime)&&!Number.isNaN(Date.parse(b.departureTime)));
 }
 return {originPlaceId:b.originPlaceId,destinationPlaceId:b.destinationPlaceId,mode:b.mode,departureTime:b.departureTime};
}
