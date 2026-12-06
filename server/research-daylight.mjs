// Approximate geometric daylight, not operating hours, weather or safe access.
// NOAA general solar position equations: https://gml.noaa.gov/grad/solcalc/solareqns.PDF
import {coordinates} from './routing-point.mjs';
import {iso} from './research-calendar.mjs';
const DAY=86400000,MIN=60000,rad=Math.PI/180;
function solarTerms(date){
 const t=Date.parse(date),year=Number(date.slice(0,4)),start=Date.parse(year+'-01-01'),end=Date.parse((year+1)+'-01-01');
 const g=2*Math.PI*(t-start)/(end-start);
 const eq=229.18*(0.000075+0.001868*Math.cos(g)-0.032077*Math.sin(g)-0.014615*Math.cos(2*g)-0.040849*Math.sin(2*g));
 const decl=0.006918-0.399912*Math.cos(g)+0.070257*Math.sin(g)-0.006758*Math.cos(2*g)+0.000907*Math.sin(2*g)-0.002697*Math.cos(3*g)+0.00148*Math.sin(3*g);
 return {eq,decl};
}
function solarOffsets(date,point){
 const {eq,decl}=solarTerms(date),lat=point.latitude*rad;
 // Geometric horizon, rather than extending to the refracted sunrise/sunset.
 const cosH=-Math.tan(lat)*Math.tan(decl);
 if(!Number.isFinite(cosH)||Math.abs(cosH)>=1)return null;
 const noon=720-4*point.longitude-eq,half=4*Math.acos(cosH)/rad;
 return {noon,start:noon-half,end:noon+half};
}
function local(ms,format){
 const p=Object.fromEntries(format.formatToParts(new Date(ms)).map(x=>[x.type,x.value]));
 return {date:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute,minute:Number(p.hour)*60+Number(p.minute)};
}
export function daylightWindow(date,point,zone){
 const p=coordinates(point);
 if(!iso(date)||!p||typeof zone!=='string'||!zone)return null;
 let f;try{f=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});}catch{return null}
 const offsets=solarOffsets(date,p);if(!offsets)return null;
 const t=Date.parse(date),base=[t-DAY,t,t+DAY].find(b=>local(b+offsets.noon*MIN,f).date===date);
 if(base===undefined)return null;
 const start=base+Math.ceil(offsets.start)*MIN,end=base+Math.floor(offsets.end)*MIN;
 const lo=local(start,f),hi=local(end,f);
 // Polar, split-local-day and daylight-saving clock discontinuities remain
 // unresolved rather than returning a guessed all-day access interval.
 if(lo.date!==date||hi.date!==date||hi.minute<=lo.minute||hi.minute-lo.minute!==(end-start)/MIN)return null;
 return {start:lo.time,end:hi.time,basis:'approximate_geometric_daylight'};
}
