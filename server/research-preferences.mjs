// Explicit traveler preferences; missing provider fields are unknown, not zero.
const fail=code=>Object.assign(Error(code),{code});
const number=(v,lo,hi)=>typeof v==='number'&&Number.isFinite(v)&&v>=lo&&v<=hi;
const nullable=(v,lo,hi)=>v===null||number(v,lo,hi);
export const DEFAULT_PREFERENCES=Object.freeze({priority:'time',maxWalkMetersPerLeg:null,maxWalkMinutesPerLeg:null,maxTransfersPerLeg:null,maxFarePerLeg:null,preferredModes:[]});
export function normalizePreferences(raw){
 if(raw===undefined)return {...DEFAULT_PREFERENCES,preferredModes:[]};
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>!Object.hasOwn(DEFAULT_PREFERENCES,k)))throw fail('INVALID_TRAVEL_PREFERENCES');
 const p={...DEFAULT_PREFERENCES,...raw};
 if(!['time','comfort','cost','balanced'].includes(p.priority)||!nullable(p.maxWalkMetersPerLeg,0,100000)||!nullable(p.maxWalkMinutesPerLeg,0,1440)||!nullable(p.maxTransfersPerLeg,0,100)||!Array.isArray(p.preferredModes)||new Set(p.preferredModes).size!==p.preferredModes.length||!p.preferredModes.every(m=>['walk','car','transit'].includes(m)))throw fail('INVALID_TRAVEL_PREFERENCES');
 if(p.maxFarePerLeg!==null&&(!p.maxFarePerLeg||typeof p.maxFarePerLeg!=='object'||Array.isArray(p.maxFarePerLeg)||Object.keys(p.maxFarePerLeg).some(k=>!['currency','amount'].includes(k))||!/^[A-Z]{3}$/.test(p.maxFarePerLeg.currency??'')||!number(p.maxFarePerLeg.amount,0,1000000)))throw fail('INVALID_TRAVEL_PREFERENCES');
 return {...p,preferredModes:[...p.preferredModes]};
}
export function transportMetrics(o){
 const walkingMinutes=o.mode==='walk'?o.durationMinutes:o.mode==='transit'?o.transit?.walkingMinutes??null:null;
 const walkingMeters=o.mode==='walk'?o.distanceMeters:o.mode==='transit'?o.transit?.walkingMeters??null:null;
 const transfers=o.mode==='transit'?o.transit?.transfers??null:0;
 // Walking has no ticket fare. Car fuel/parking/rental costs and walking
 // from parking are not measured. Do not claim these are zero.
 const fare=o.mode==='walk'?{amount:0,currency:null}:o.mode==='transit'?o.transit?.reportedFare??null:null;
 return {elapsedMinutes:o.arrival-o.departure,walkingMinutes,walkingMeters,transfers,fare};
}
function violation(m,p){
 for(const [key,value,limit] of [['WALK_DISTANCE',m.walkingMeters,p.maxWalkMetersPerLeg],['WALK_TIME',m.walkingMinutes,p.maxWalkMinutesPerLeg],['TRANSFERS',m.transfers,p.maxTransfersPerLeg]]){
  if(limit===null)continue;
  if(!number(value,0,1e9))return key+'_UNKNOWN';
  if(value>limit)return key+'_LIMIT';
 }
 if(p.maxFarePerLeg!==null){
  if(!m.fare||!number(m.fare.amount,0,1e9))return 'FARE_UNKNOWN';
  if(m.fare.currency!==null&&m.fare.currency!==p.maxFarePerLeg.currency)return 'FARE_CURRENCY_MISMATCH';
  if(m.fare.amount>p.maxFarePerLeg.amount)return 'FARE_LIMIT';
 }
 return null;
}
const ordered=(a,b)=>{for(let i=0;i<a.length;i++)if(a[i]!==b[i])return a[i]<b[i]?-1:1;return 0;};
export function rankTransportOptions(options,raw){
 const p=normalizePreferences(raw);
 const eligible=[],excluded=[];
 for(const o of options){
  if(o.status!=='available_estimate'){excluded.push(o);continue;}
  const m=transportMetrics(o),reason=violation(m,p),item={...o,metrics:m};
  if(reason)excluded.push({...item,status:'preference_blocked',reason});else eligible.push(item);
 }
 const currencies=new Set(eligible.flatMap(o=>o.metrics.fare?.currency?[o.metrics.fare.currency]:[]));
 const costComparable=eligible.length>0&&currencies.size<=1&&eligible.every(o=>o.metrics.fare&&number(o.metrics.fare.amount,0,1e9));
 const comfortComparable=eligible.length>0&&eligible.every(o=>number(o.metrics.walkingMinutes,0,1440)&&number(o.metrics.transfers,0,10000));
 const warnings=[];
 if(p.priority==='cost'&&!costComparable)warnings.push('COST_COMPARISON_INCOMPLETE');
 if(['comfort','balanced'].includes(p.priority)&&!comfortComparable)warnings.push('COMFORT_COMPARISON_INCOMPLETE');
 const effectivePriority=p.priority==='cost'&&!costComparable||['comfort','balanced'].includes(p.priority)&&!comfortComparable?'time':p.priority;
 const score=o=>{
  const m=o.metrics,preferred=p.preferredModes.length?(p.preferredModes.indexOf(o.mode)<0?p.preferredModes.length:p.preferredModes.indexOf(o.mode)):0;
  // Comfort proxy is measured walking minutes plus transfer count; it is
  // not a claim of accessibility, crowding, seating or child suitability.
  if(effectivePriority==='comfort')return [m.walkingMinutes,m.transfers,m.elapsedMinutes,preferred];
  if(effectivePriority==='cost')return [m.fare.amount,m.elapsedMinutes,preferred];
  if(effectivePriority==='balanced')return [m.elapsedMinutes+m.walkingMinutes+10*m.transfers,m.elapsedMinutes,preferred];
  return [m.elapsedMinutes,preferred];
 };
 eligible.sort((a,b)=>ordered(score(a),score(b)));
 return {best:eligible[0]??null,options:[...eligible,...excluded],effectivePriority,requestedPriority:p.priority,warnings,costComparable,comfortComparable};
}
