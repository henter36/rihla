// Structured activity preferences. Lexical interests are suggestions only.
// User-reviewed annotations are explicitly separate from source verification.
const fail=code=>Object.assign(Error(code),{code});
const int=(v,lo,hi)=>Number.isInteger(v)&&v>=lo&&v<=hi;
const nullableInt=(v,lo,hi)=>v===null||int(v,lo,hi);
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const clean=s=>typeof s==='string'?s.normalize('NFKC').trim().replace(/\s+/g,' '):'';
const money=v=>object(v)&&Object.keys(v).every(k=>['currency','amount'].includes(k))&&/^[A-Z]{3}$/.test(v.currency??'')&&typeof v.amount==='number'&&Number.isFinite(v.amount)&&v.amount>=0&&v.amount<=1000000;
export const INTERESTS=['nature','culture','history','art','family','shopping','food','workshops','markets','local_experiences','sport'];
const words={
 nature:'nature|park|garden|forest|beach|parc|jardins?|bosque|playa|naturaleza|حديقة|غابة|شاطئ|طبيعة',
 culture:'museum|museu|museo|theatre|teatre|teatro|culture|متحف|مسرح|ثقافة',
 history:'castle|castell|castillo|historic|història|historia|قلعة|تاريخ',
 art:'art|gallery|galeria|exposició|exhibition|فن|معرض',
 family:'family|children|kids|familiar|infantil|infància|أطفال|عائلي',
 shopping:'shopping|mall|botiga|tienda|تسوق|متجر',
 food:'food|restaurant|gastronomia|gastronomy|cuina|مطعم|طعام|مأكولات',
 workshops:'workshop|taller|atelier|ورشة',
 markets:'market|mercat|mercado|سوق',
 local_experiences:'guided tour|visita guiada|local craft|artisan|artesania|جولة إرشادية|حرف',
 sport:'sport|esport|deporte|cycling|رياضة'
};
const patterns=Object.fromEntries(Object.entries(words).map(([k,v])=>[k,new RegExp('(?:^|[^\\p{L}])(?:'+v+')(?:$|[^\\p{L}])','iu')]));
const effort=['low','moderate','high'];
const defaults={interests:[],deprioritize:[],excludedActivityIds:[],childAges:[],requireAgeEvidence:false,maxEffort:null,maxVisitMinutes:null,maxDailyActivities:null,maxDailyVisitMinutes:null,minGapMinutes:0,dailyAdmissionBudget:null};
const uniqueList=(a,test,max)=>Array.isArray(a)&&a.length<=max&&new Set(a).size===a.length&&a.every(value=>test(value));
export function normalizeActivityPreferences(raw){
 if(raw===undefined||raw===null)return null;
 if(!object(raw)||Object.keys(raw).some(k=>!Object.hasOwn(defaults,k)))throw fail('INVALID_ACTIVITY_PREFERENCES');
 const p={...defaults,...raw};
 if(!uniqueList(p.interests,x=>INTERESTS.includes(x),INTERESTS.length)||!uniqueList(p.deprioritize,x=>INTERESTS.includes(x),INTERESTS.length)||p.interests.some(x=>p.deprioritize.includes(x))||!uniqueList(p.excludedActivityIds,x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x),100)||!Array.isArray(p.childAges)||p.childAges.length>12||!p.childAges.every(x=>int(x,0,17))||typeof p.requireAgeEvidence!=='boolean'||p.requireAgeEvidence&&!p.childAges.length||p.maxEffort!==null&&!effort.includes(p.maxEffort)||!nullableInt(p.maxVisitMinutes,1,1440)||!nullableInt(p.maxDailyActivities,0,40)||!nullableInt(p.maxDailyVisitMinutes,0,1440)||!int(p.minGapMinutes,0,180)||p.dailyAdmissionBudget!==null&&!money(p.dailyAdmissionBudget))throw fail('INVALID_ACTIVITY_PREFERENCES');
 return {...p,interests:[...p.interests],deprioritize:[...p.deprioritize],excludedActivityIds:[...p.excludedActivityIds],childAges:[...p.childAges],dailyAdmissionBudget:p.dailyAdmissionBudget?{...p.dailyAdmissionBudget}:null};
}
export function normalizeActivityFacts(raw=[]){
 if(!Array.isArray(raw)||raw.length>100)throw fail('INVALID_ACTIVITY_FACTS');
 const facts=new Map();
 for(const f of raw){
  if(!object(f)||Object.keys(f).some(k=>!['id','name','place','basis','suitableAges','effort','partyAdmissionEstimate'].includes(k))||typeof f.id!=='string'||!f.id||facts.has(f.id)||!clean(f.name)||!clean(f.place)||typeof f.basis!=='string'||!f.basis.trim()||f.basis.length>1000)throw fail('INVALID_ACTIVITY_FACTS');
  if(f.suitableAges!==undefined&&(!object(f.suitableAges)||Object.keys(f.suitableAges).some(k=>!['min','max'].includes(k))||!int(f.suitableAges.min,0,17)||!int(f.suitableAges.max,f.suitableAges.min,17)))throw fail('INVALID_ACTIVITY_FACTS');
  if(f.effort!==undefined&&!effort.includes(f.effort)||f.partyAdmissionEstimate!==undefined&&!money(f.partyAdmissionEstimate))throw fail('INVALID_ACTIVITY_FACTS');
  facts.set(f.id,{...f,provenance:'user_reported_not_independently_verified'});
 }
 return facts;
}
export const activityTags=name=>INTERESTS.filter(k=>patterns[k].test(clean(name)));
export function activityPolicy(cards,raw,factsRaw=[]){
 const p=normalizeActivityPreferences(raw);
 if(!p)return null;
 const facts=normalizeActivityFacts(factsRaw),decisions=new Map();
 for(const c of cards){
  const fact=facts.get(c.id),f=fact&&clean(fact.name)===clean(c.name)&&clean(fact.place)===clean(c.place)?fact:null;
  const tags=activityTags(c.name);
  const preferred=tags.filter(k=>p.interests.includes(k)),deprioritized=tags.filter(k=>p.deprioritize.includes(k));
  const duration=c.calendar?.visitMinutes??c.durationMinutes??null;
  const reasons=[],warnings=[];
  if(fact&&!f)warnings.push('ACTIVITY_FACT_IDENTITY_MISMATCH');
  if(p.excludedActivityIds.includes(c.id))reasons.push('USER_EXCLUDED_ACTIVITY');
  if(p.maxVisitMinutes!==null&&(!int(duration,1,1440)||duration>p.maxVisitMinutes))reasons.push(duration===null?'VISIT_DURATION_UNKNOWN':'VISIT_DURATION_LIMIT');
  if(p.childAges.length){
   if(!f?.suitableAges){(p.requireAgeEvidence?reasons:warnings).push('AGE_SUITABILITY_UNKNOWN');}
   else if(p.childAges.some(a=>a<f.suitableAges.min||a>f.suitableAges.max))reasons.push('CHILD_AGE_OUTSIDE_REPORTED_RANGE');
  }
  if(p.maxEffort!==null){
   if(!f?.effort)reasons.push('EFFORT_UNKNOWN');
   else if(effort.indexOf(f.effort)>effort.indexOf(p.maxEffort))reasons.push('EFFORT_LIMIT');
  }
  const price=f?.partyAdmissionEstimate??null;
  if(p.dailyAdmissionBudget){
   if(!price)reasons.push('PARTY_ADMISSION_ESTIMATE_UNKNOWN');
   else if(price.currency!==p.dailyAdmissionBudget.currency)reasons.push('ADMISSION_CURRENCY_MISMATCH');
   else if(price.amount>p.dailyAdmissionBudget.amount)reasons.push('DAILY_ADMISSION_BUDGET_LIMIT');
  }
  decisions.set(c.id,{id:c.id,tags,tagBasis:'lexical_title_hint_only',preferred,deprioritized,score:preferred.length*2-deprioritized.length*2,eligible:!reasons.length,reasons,warnings,partyAdmissionEstimate:price,reportedFacts:f?{basis:f.basis,provenance:f.provenance,suitableAges:f.suitableAges??null,effort:f.effort??null}:null});
 }
 function dayReason(d,c,a){
  if(p.maxDailyActivities!==null&&d.activities.length+1>p.maxDailyActivities)return 'DAILY_ACTIVITY_COUNT_LIMIT';
  if(p.maxDailyVisitMinutes!==null&&d.activities.reduce((n,x)=>n+x.duration,0)+a.duration>p.maxDailyVisitMinutes)return 'DAILY_VISIT_MINUTES_LIMIT';
  if(p.dailyAdmissionBudget){
   const prices=[...d.activities.map(x=>decisions.get(x.id)?.partyAdmissionEstimate),decisions.get(c.id)?.partyAdmissionEstimate];
   if(prices.some(x=>!x||x.currency!==p.dailyAdmissionBudget.currency))return 'PARTY_ADMISSION_ESTIMATE_UNKNOWN';
   if(prices.reduce((n,x)=>n+x.amount,0)>p.dailyAdmissionBudget.amount+1e-8)return 'DAILY_ADMISSION_BUDGET_LIMIT';
  }
  if(d.activities.some(x=>a.start<x.start+x.duration+p.minGapMinutes&&a.start+a.duration+p.minGapMinutes>x.start))return 'MINIMUM_ACTIVITY_GAP_CONFLICT';
  return null;
 }
 return {preferences:p,decisions,dayReason,sort:(a,b)=>(decisions.get(b.id)?.score??0)-(decisions.get(a.id)?.score??0)};
}
