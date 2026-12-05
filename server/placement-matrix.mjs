// Deterministic reference solver for a trusted, request-local walking matrix.
// Preserves activity order; tests every insertion position and every supplied
// candidate window. This is a baseline for comparison with OR-Tools, not
// the full orienteering solver. No API requests or matrix persistence.
import {createHash} from 'node:crypto';
import {localInstant} from './research-transport.mjs';
export const MATRIX_LIMITS=Object.freeze({maxStops:27,maxDays:45,maxAgeMs:600000,buffer:5,rest:15});
const integer=(x,a,b)=>Number.isSafeInteger(x)&&x>=a&&x<=b;
const locked=a=>a.fixed||a.completed||a.bookingKey;
const exact=(o,keys)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export const matrixKey=(trip,c)=>hash([trip,c.candidateId??null,c.title,c.place,c.duration,c.openingWindows]);
const edgeKey=(a,b)=>JSON.stringify([a,b]);
function nodes(day,c){
 return [{id:'$start',place:day.startPlace},...day.activities.map(a=>({id:a.id,place:a.place})),{id:'$candidate',place:c.place},{id:'$end',place:day.endPlace}];
}
function readDay(day,c,row){
 if(!exact(row,['dayId','date','zone','mode','stops','legs'])||row.dayId!==day.id||row.date!==day.date||row.zone!==day.zone||row.mode!=='walk'||day.mode!=='walk'){return null}
 const expected=nodes(day,c);
 if(expected.length>MATRIX_LIMITS.maxStops||new Set(expected.map(n=>n.id)).size!==expected.length||!Array.isArray(row.stops)||row.stops.length!==expected.length){return null}
 const stops=new Map();
 for(const s of row.stops){
  if(!exact(s,['id','place','identityRef'])||typeof s.identityRef!=='string'||!s.identityRef.trim()||s.identityRef.length>256||stops.has(s.id)){return null}
  stops.set(s.id,s);
 }
 if(expected.some(n=>stops.get(n.id)?.place!==n.place)){return null}
 if(!Array.isArray(row.legs)||row.legs.length!==expected.length*(expected.length-1)){return null}
 const edges=new Map();
 for(const leg of row.legs){
  if(!exact(leg,['from','to','minutes','walkMeters'])||!stops.has(leg.from)||!stops.has(leg.to)||leg.from===leg.to||!integer(leg.minutes,0,1440)||!integer(leg.walkMeters,0,1000000)){return null}
  const key=edgeKey(leg.from,leg.to);
  if(edges.has(key)){return null}
  edges.set(key,leg);
 }
 return (from,to)=>edges.get(edgeKey(from,to));
}
function existingWindow(a){
 // Unlocked alone is not permission to move a visit without bounds.
 if(locked(a)||!integer(a.earliest,0,1439)||!integer(a.latest,a.earliest+a.duration,1440)){return {lo:a.start,hi:a.start}}
 return {lo:a.earliest,hi:a.latest-a.duration};
}
function sequenceLegs(sequence,get){
 const ids=['$start',...sequence.map(n=>n.id),'$end'];
 return ids.slice(1).map((id,i)=>get(ids[i],id));
}
function gap(leg,between){
 return leg.minutes+MATRIX_LIMITS.buffer+(between?MATRIX_LIMITS.rest:0);
}
function backBounds(sequence,legs,day){
 const latest=new Array(sequence.length);
 let end=day.end;
 for(let i=sequence.length-1;i>=0;i--){
  const a=sequence[i];
  latest[i]=Math.min(a.hi,end-gap(legs[i+1],i<sequence.length-1)-a.duration);
  if(latest[i]<a.lo){return null}
  end=latest[i];
 }
 return latest;
}
function schedule(sequence,legs,day,latest){
 let finish=day.start;
 const times=[];
 for(let i=0;i<sequence.length;i++){
  const a=sequence[i],lo=Math.max(a.lo,finish+gap(legs[i],i>0));
  if(lo>latest[i]){return null}
  const start=a.id==='$candidate'?lo:Math.max(lo,Math.min(a.original,latest[i]));
  times.push({id:a.id,start});
  finish=start+a.duration;
 }
 if(finish+gap(legs.at(-1),false)>day.end){return null}
 return times;
}
const totalWalk=legs=>legs.reduce((n,l)=>n+l.walkMeters,0);
function plansForDay(day,c,get,walkBudgetKm){
 const existing=day.activities.map(a=>({id:a.id,duration:a.duration,original:a.start,...existingWindow(a)}));
 const baseline=totalWalk(sequenceLegs(existing,get)),plans=[];
 for(const w of c.openingWindows.filter(w=>w.date===day.date)){
  const added={id:'$candidate',duration:c.duration,lo:w.start,hi:w.end-c.duration};
  if(added.hi<added.lo){continue}
  for(let i=0;i<=existing.length;i++){
   const sequence=[...existing.slice(0,i),added,...existing.slice(i)];
   const legs=sequenceLegs(sequence,get),walk=totalWalk(legs);
   if(Number.isFinite(walkBudgetKm)&&walk>walkBudgetKm*1000){continue}
   const bounds=backBounds(sequence,legs,day);
   if(!bounds){continue}
   const times=schedule(sequence,legs,day,bounds);
   if(!times){continue}
   const start=times.find(a=>a.id==='$candidate').start;
   const moves=existing.flatMap(a=>{
    const newStart=times.find(x=>x.id===a.id).start;
    return newStart===a.original?[]:[{id:a.id,start:newStart,delta:Math.abs(newStart-a.original)}];
   });
   plans.push({dayId:day.id,date:day.date,start,earliest:w.start,latest:w.end,moves,walkDeltaKm:Math.round((walk-baseline)/10)/100,walkMeters:walk,travelMinutes:legs.reduce((n,l)=>n+l.minutes,0)});
  }
 }
 return plans;
}
export function matrixInsertionPlans(trip,c,matrix,{now=Date.now(),walkBudgetKm=null}={}){
 if(!exact(matrix,['key','observedAt','expiresAt','days'])||matrix.key!==matrixKey(trip,c)||!Array.isArray(matrix.days)||matrix.days.length>MATRIX_LIMITS.maxDays){return {status:'invalid',plans:[]}}
 const start=Date.parse(matrix.observedAt),end=Date.parse(matrix.expiresAt);
 if(!Number.isFinite(start)||!Number.isFinite(end)||!Number.isFinite(now)||start>now||end<=now||end-start>MATRIX_LIMITS.maxAgeMs){return {status:'invalid',plans:[]}}
 if(walkBudgetKm!==null&&(!Number.isFinite(walkBudgetKm)||walkBudgetKm<0)){return {status:'invalid',plans:[]}}
 const rows=new Map();
 for(const row of matrix.days){
  if(!row||rows.has(row.dayId)||!trip.days.some(d=>d.id===row.dayId)){return {status:'invalid',plans:[]}}
  rows.set(row.dayId,row);
 }
 const plans=[],skippedDays=[];
 for(const day of trip.days){
  if(!c.openingWindows.some(w=>w.date===day.date)){continue}
  if(Date.parse(localInstant(day.date,day.start,day.zone))<=now){return {status:'invalid',plans:[]}}
  const row=rows.get(day.id),get=row&&readDay(day,c,row);
  if(!get){skippedDays.push(day.id);continue}
  plans.push(...plansForDay(day,c,get,walkBudgetKm));
 }
 // Minimize disturbance first, then measured walking and travel time.
 const shift=p=>p.moves.reduce((n,m)=>n+m.delta,0);
 plans.sort((a,b)=>a.moves.length-b.moves.length||shift(a)-shift(b)||a.walkMeters-b.walkMeters||a.travelMinutes-b.travelMinutes||a.date.localeCompare(b.date)||a.start-b.start);
 const seen=new Set();
 const unique=plans.filter(p=>{
  const key=JSON.stringify([p.dayId,p.start,p.moves.map(m=>[m.id,m.start])]);
  if(seen.has(key)){return false}
  seen.add(key);return true;
 });
 return {status:'ready',plans:unique,skippedDays,expiresAt:end};
}
