export type Mode = 'car'|'transit'|'walk'|'taxi';
export type Activity = {id:string; title:string; place:string; start:number; duration:number; durationBasis?:'published'|'model_estimate'|'traveler'; earliest?:number; latest?:number; fixed?:boolean; completed?:boolean; bookingKey?:string; bookingEvidence?:'provider'|'user'};
export type Day = {id:string; date:string; zone:string; startPlace:string; endPlace:string; start:number; end:number; mode:Mode; activities:Activity[]};
export type Route = {from:string; to:string; mode:Mode; minutes:number; evidence:'verified'|'estimate'; departure?:number; arrival?:number; dayId?:string};
export type Trip = {id:string; revision:number; days:Day[]; routes:Route[]; destination?:string; destinationCity?:string; destinationCountry?:string; travelers?:{adults:number;children:number}};
export type Issue = {day:string; code:string; message:string; blocking:boolean};
export type Proposal = {baseRevision:number; next:Trip; issues:Issue[]; affected:string[]};
export type Edit = {kind:'delay';day:string; minutes:number}|{kind:'replace';day:string;id:string; activity:Activity}|{kind:'remove';day:string;id:string}|{kind:'endPlace';day:string;place:string};
export type Booking = {provider:string; reference:string; day:string; title:string; place:string; start:number; duration:number; status:'confirmed'|'pending'; evidence:'provider'|'user'};
const clone=<T>(v:T):T=>structuredClone(v);
const locked=(a:Activity)=>!!(a.fixed||a.completed||a.bookingKey);
function dayOf(t:Trip,id:string):Day {const d=t.days.find(x=>x.id===id);if(!d)throw Error('unknown day');return d;}
function activityOf(d:Day,id:string):Activity {const a=d.activities.find(x=>x.id===id);if(!a)throw Error('unknown activity');return a;}
function checkInt(n:number,min=0,max=1440){if(!Number.isInteger(n)||n<min||n>max)throw Error('invalid minutes');}
function issue(day:string,code:string,message:string,blocking=true):Issue{return {day,code,message,blocking};}
// Times are local minutes on a single day; overnight transfers are deliberately unsupported.
function arrival(t:Trip,d:Day,from:string,to:string,at:number,issues:Issue[]):number|null {
 if(from===to)return at;
 const routes=t.routes.filter(r=>r.from===from&&r.to===to&&r.mode===d.mode&&(r.dayId===undefined||r.dayId===d.id));
 const options=routes.flatMap(r=>{if(r.evidence!=='verified')return [];if(!Number.isInteger(r.minutes)||r.minutes<0)return [];if(d.mode==='transit'){if(r.dayId!==d.id||r.departure===undefined||r.arrival===undefined||r.departure<at||r.arrival<r.departure||r.arrival>1440)return [];return [r.arrival];}return [at+r.minutes];});
 if(!options.length){issues.push(issue(d.id,'ROUTE_UNVERIFIED',`لا يوجد انتقال مؤكد من ${from} إلى ${to} بعد الدقيقة ${at}`));return null;}
 return Math.min(...options);
}
export function assess(t:Trip):Issue[]{
 const out:Issue[]=[];
 for(let i=0;i<t.days.length;i++){
  const d=t.days[i]; if(i&&t.days[i-1].endPlace!==d.startPlace)out.push(issue(d.id,'DAY_CONTINUITY','نقطة الانطلاق لا تطابق مبيت اليوم السابق؛ يلزم مسار أو تعديل صريح'));
  let cursor=d.start, place=d.startPlace;
  for(const a of d.activities){
   const reach=arrival(t,d,place,a.place,cursor,out);
   if(reach!==null&&reach>a.start)out.push(issue(d.id,'ARRIVAL_CONFLICT',`تعذر الوصول في الموعد: ${a.title}`));
   if(a.start<cursor)out.push(issue(d.id,'OVERLAP',`تداخل زمني: ${a.title}`));
   if(a.start<(a.earliest??0)||a.start+a.duration>(a.latest??d.end))out.push(issue(d.id,'WINDOW_CONFLICT',`خارج النافذة الزمنية: ${a.title}`));
   cursor=Math.max(cursor,a.start+a.duration);place=a.place;
  }
  const reach=arrival(t,d,place,d.endPlace,cursor,out);if(cursor>d.end||(reach!==null&&reach>d.end))out.push(issue(d.id,'DAY_END','تعذر الوصول إلى المبيت ضمن نهاية اليوم'));
 }
 return out;
}
function reflow(t:Trip,d:Day,offset:number){
 let cursor=d.start+offset,place=d.startPlace;const ignored:Issue[]=[];
 for(const a of d.activities){
  if(a.completed){cursor=Math.max(cursor,a.start+a.duration);place=a.place;continue;}
  const reach=arrival(t,d,place,a.place,cursor,ignored);
  if(!locked(a)&&reach!==null)a.start=Math.max(reach,a.earliest??0,a.start);
  cursor=Math.max(cursor,a.start+a.duration);place=a.place;
 }
 return ignored;
}
export function propose(trip:Trip,edit:Edit):Proposal {
 const next=clone(trip),d=dayOf(next,edit.day);const i=next.days.indexOf(d);const affected=[d.id];let delay=0;
 if(edit.kind==='delay'){if(d.activities.some(a=>a.completed))throw Error('active day needs current-position replan');checkInt(edit.minutes);delay=edit.minutes;d.start+=delay;checkInt(d.start);if(d.start>d.end)throw Error('delay exceeds day');}
 if(edit.kind==='replace'||edit.kind==='remove'){
  const a=activityOf(d,edit.id);if(locked(a))throw Error('protected activity');
  const p=d.activities.indexOf(a);
  if(edit.kind==='remove')d.activities.splice(p,1);
  else{const b=clone(edit.activity);if(b.bookingKey||b.fixed||b.completed||d.activities.some(x=>x.id===b.id&&x.id!==a.id))throw Error('invalid replacement');checkInt(b.start);checkInt(b.duration,1);d.activities[p]=b;}
 }
 if(edit.kind==='endPlace'){if(!edit.place.trim())throw Error('empty location');d.endPlace=edit.place;for(let j=i+1;j<next.days.length;j++)affected.push(next.days[j].id);}
 const reflowIssues=reflow(next,d,0);
 const issues=assess(next);for(const x of reflowIssues)if(!issues.some(y=>y.day===x.day&&y.code===x.code&&y.message===x.message))issues.push(x);
 // Missing route evidence on an untouched day is not a schedule change.
 // Keep all issues visible; only structural conflicts extend review scope.
 for(const x of issues)if(x.code!=='ROUTE_UNVERIFIED'&&!affected.includes(x.day))affected.push(x.day);
 return {baseRevision:trip.revision,next,issues,affected};
}
export function approve(current:Trip,p:Proposal):Trip {
 if(current.id!==p.next.id||current.revision!==p.baseRevision||p.next.revision!==p.baseRevision)throw Error('stale proposal');
 if(p.issues.some(i=>i.blocking)||assess(p.next).some(i=>i.blocking))throw Error('unresolved constraints');
 for(const d of current.days){const n=dayOf(p.next,d.id);for(const a of d.activities.filter(locked)){const b=n.activities.find(x=>x.id===a.id);if(!b||JSON.stringify(a)!==JSON.stringify(b))throw Error('protected activity changed');}}
 const next=clone(p.next);next.revision=current.revision+1;return next;
}
// Imports confirmation metadata, never sends a booking request. User evidence stays distinct from provider evidence.
export function importBooking(trip:Trip,b:Booking):{trip:Trip;imported:boolean;issues:Issue[];evidence:Booking['evidence']} {
 if(b.status!=='confirmed'||!b.reference.trim()||!b.provider.trim())throw Error('no confirmed reference');checkInt(b.start);checkInt(b.duration,1);
 const key=JSON.stringify([b.provider.trim().toLowerCase(),b.reference.trim()]);
 const existing=trip.days.flatMap(d=>d.activities).find(a=>a.bookingKey===key);
 if(existing)return {trip:clone(trip),imported:false,issues:assess(trip),evidence:existing.bookingEvidence??'user'};
 const next=clone(trip),d=dayOf(next,b.day);const id='booking:'+key;
 if(next.days.some(x=>x.activities.some(a=>a.id===id)))throw Error('duplicate activity id');
 d.activities.push({id,title:b.title,place:b.place,start:b.start,duration:b.duration,fixed:true,bookingKey:key,bookingEvidence:b.evidence});d.activities.sort((a,b)=>a.start-b.start);next.revision++;
 return {trip:next,imported:true,issues:assess(next),evidence:b.evidence};
}
