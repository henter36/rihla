// Coverage is observed evidence, never the model's claim of exhaustiveness.
// Operator declares scope and access; inclusion does not grant storage rights.
export const SOURCE_CATEGORIES=Object.freeze(['rihla_index','rihla_templates','rihla_experiences','organizers','local_institutions','activity_platforms','local_media_communities','specialist']);
const access=['public_review_allowed','not_connected','not_authorized','not_applicable','not_assessed'];
const fail=code=>Object.assign(Error(code),{code});
const text=(s,n=200)=>typeof s==='string'&&s.trim().length>0&&s.length<=n;
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const norm=x=>String(x??'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const exact=(o,keys)=>obj(o)&&Object.keys(o).every(k=>keys.includes(k));
const id=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(s);
function safeURL(s){
 try{const u=new URL(s);if(typeof s!=='string'||s.length>2000||u.protocol!=='https:'||u.username||u.password||u.port||!/[a-z]/i.test(u.hostname))return null;u.hash='';return u}catch{return null}
}
const hostOK=s=>typeof s==='string'&&s.length<=253&&/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(s);
export function sourceRegistryTemplate(destination){
 if(!text(destination))throw fail('SOURCE_DESTINATION_INVALID');
 return {version:1,destination,languages:[],categories:SOURCE_CATEGORIES.map(category=>({category,access:category.startsWith('rihla_')?'not_connected':'not_assessed',basis:'',sources:[]}))};
}
export function validateSourceRegistry(raw,destination){
 if(!exact(raw,['version','destination','languages','categories'])||raw.version!==1||!text(raw.destination)||norm(raw.destination)!==norm(destination)||!Array.isArray(raw.languages)||raw.languages.length>8||raw.languages.some(x=>typeof x!=='string'||!/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/.test(x))||new Set(raw.languages).size!==raw.languages.length||!Array.isArray(raw.categories)||raw.categories.length!==SOURCE_CATEGORIES.length)throw fail('SOURCE_REGISTRY_INVALID');
 const seen=new Set(),sourceIds=new Set(),rules=new Set();let total=0;
 const categories=raw.categories.map(c=>{
  if(!exact(c,['category','access','basis','sources'])||!SOURCE_CATEGORIES.includes(c.category)||seen.has(c.category)||!access.includes(c.access)||typeof c.basis!=='string'||c.basis.length>500||!['not_assessed','not_connected'].includes(c.access)&&!text(c.basis,500)||!Array.isArray(c.sources)||c.sources.length>20)throw fail('SOURCE_CATEGORY_INVALID');
  seen.add(c.category);
  if(c.category.startsWith('rihla_')&&c.access==='public_review_allowed')throw fail('SOURCE_INTERNAL_ADAPTER_NOT_CONNECTED');
  if(c.access!=='public_review_allowed'&&c.sources.length)throw fail('SOURCE_ACCESS_CONFLICT');
  const sources=c.sources.map(s=>{
   if(!exact(s,['id','name','host','pathPrefix','language','activityTypes','basis'])||!id(s.id)||sourceIds.has(s.id)||!text(s.name)||!hostOK(s.host)||typeof s.pathPrefix!=='string'||s.pathPrefix.length>300||!/^\/[A-Za-z0-9/_~.%+-]*$/.test(s.pathPrefix)||s.pathPrefix.includes('..')||s.pathPrefix.includes('%')||!raw.languages.includes(s.language)||!Array.isArray(s.activityTypes)||s.activityTypes.length>12||s.activityTypes.some(x=>!text(x,80))||!text(s.basis,500))throw fail('SOURCE_ENTRY_INVALID');
   const prefix=s.pathPrefix.replace(/\/+$/,'')||'/';
   const key=s.host+'|'+prefix;
   if(rules.has(key))throw fail('SOURCE_MATCH_AMBIGUOUS');
   rules.add(key);sourceIds.add(s.id);total++;
   return {...s,pathPrefix:prefix};
  });
  if(c.access==='public_review_allowed'&&!sources.length)throw fail('SOURCE_ENTRY_REQUIRED');
  return {...c,sources};
 });
 if(total>60)throw fail('SOURCE_REGISTRY_LIMIT');
 return {version:1,destination:raw.destination,languages:[...raw.languages],categories};
}
function match(registry,raw){
 const u=safeURL(raw);if(!u)return null;
 const matches=registry.categories.flatMap(c=>c.sources.filter(s=>u.hostname===s.host&&(s.pathPrefix==='/'||u.pathname===s.pathPrefix||u.pathname.startsWith(s.pathPrefix+'/'))).map(s=>({...s,category:c.category}))).sort((a,b)=>b.pathPrefix.length-a.pathPrefix.length);
 return matches[0]??null;
}
export function registeredSourceScope(raw,destination,url){
 if(!raw)return null;
 const s=match(validateSourceRegistry(raw,destination),url);
 return s?{sourceId:s.id,category:s.category}:null;
}
function candidateKey(c){
 // Do not merge dated sessions merely because the title and venue match.
 const cal=c.calendar??{};
 return JSON.stringify([norm(c.name),norm(c.place),cal.date??c.date??null,cal.openingStart??c.start??null,cal.openingEnd??c.end??null,cal.dateFrom??null,cal.dateTo??null,[...(Array.isArray(cal.weekdays)?cal.weekdays:[])].sort()]);
}
export function discoverySourceHints(raw,destination,coverage=null){
 const r=validateSourceRegistry(raw,destination);
 return {languages:r.languages,sourceTargets:r.categories.filter(c=>c.access==='public_review_allowed').map(c=>({category:c.category,sources:c.sources.map(s=>({name:s.name,host:s.host,pathPrefix:s.pathPrefix,language:s.language,activityTypes:s.activityTypes}))})),coverageGaps:coverage?.categories?.filter(c=>['not_examined','no_candidate_observed','citation_only','source_unavailable','partially_examined'].includes(c.status)).map(c=>c.category)??[],note:'أهداف بحث لا إذن تخزين. ابحث بلغات الوجهة، ولا تدّعِ فحص مصدر لم تظهر له أدلة.'};
}
export function measureSourceCoverage(raw,destination,{reports=[],cards=[],inspection=null}={}){
 const registry=validateSourceRegistry(raw,destination);
 if(!Array.isArray(reports)||reports.length>8||!Array.isArray(cards)||cards.length>100)throw fail('SOURCE_COVERAGE_INPUT_INVALID');
 const rows=new Map(registry.categories.flatMap(c=>c.sources.map(s=>[s.id,{sourceId:s.id,name:s.name,category:c.category,consulted:new Set(),cited:new Set(),retrieved:new Set(),failed:new Set(),candidateKeys:new Set()}])));
 const unmapped=new Set(),allCandidates=new Set();
 function record(raw,kind){
  const u=safeURL(raw);if(!u)return null;
  const s=match(registry,raw);
  if(!s){unmapped.add(u.hostname);return null}
  const row=rows.get(s.id);row[kind].add(u.href);return row;
 }
 // Only provider-reported consulted URLs count as consultation. Citations
 // alone, model prose and planned targets do not.
 for(const report of reports){
  if(!obj(report)||!(report.status==='research_candidate'||report.status==='review_checkpoint'&&report.version===1))continue;
  for(const s of (report.consultedSources??[]).slice(0,500))record(s.url,'consulted');
  for(const s of (report.sources??[]).slice(0,100))record(s.url,'cited');
 }
 for(const c of cards){
  if(!text(c?.name,500)||!text(c.place,500))continue;
  const key=candidateKey(c);allCandidates.add(key);
  for(const s of (c.sources??[]).slice(0,50)){
   const row=record(s.url,'cited');if(row)row.candidateKeys.add(key);
  }
 }
 // Direct inspection is verification work, not a discovery search.
 for(const p of ((inspection?.result??inspection)?.pages??[]).slice(0,24)){
  if(p.status==='retrieved')record(p.url,'retrieved');
  else if(p.status==='unavailable')record(p.url,'failed');
 }
 const categories=registry.categories.map(c=>{
  const list=c.sources.map(s=>rows.get(s.id)),keys=new Set(list.flatMap(x=>[...x.candidateKeys]));
  const consulted=list.filter(x=>x.consulted.size>0).length,cited=list.filter(x=>x.cited.size>0).length,failed=list.filter(x=>x.failed.size>0).length;
  let status=c.access;
  if(c.access==='public_review_allowed'){
   status=consulted===0?(cited>0?'citation_only':failed>0?'source_unavailable':'not_examined'):consulted<list.length?'partially_examined':keys.size?'candidates_observed':'no_candidate_observed';
  }
  return {category:c.category,access:c.access,status,registeredSources:list.length,consultedSources:consulted,citedSources:cited,uniqueCandidates:keys.size,directlyRetrievedSources:list.filter(x=>x.retrieved.size>0).length,directFailureSources:failed,sources:list.map(x=>({sourceId:x.sourceId,name:x.name,consultedUrls:x.consulted.size,citedUrls:x.cited.size,uniqueCandidates:x.candidateKeys.size,directRetrieved:x.retrieved.size,directFailures:x.failed.size}))};
 });
 return {status:'observed_source_coverage',destination,uniqueCandidates:allCandidates.size,categories,unclassifiedHosts:[...unmapped].sort().slice(0,100),allSourcesExamined:false,canApprove:false,note:'أعداد الفئات قد تتداخل؛ الفحص المرصود لا يثبت شمول المصدر ولا الموعد أو التوفر. عدم ظهور مرشح ليس إثبات غياب النشاط. حقوق التخزين غير ممنوحة بهذا السجل.'};
}
export function journeySourceCoverage(state){
 if(!state?.sourceRegistry)return null;
 const stages=state.stages??{},reports=Object.entries(stages).filter(([k,v])=>k.startsWith('provider:')&&v.status==='completed'&&['provider:discovery','provider:supplement_discovery','provider:critical_review'].includes(k)).map(([,v])=>v.value);
 const primary=stages.review_primary?.value,extra=stages.review_supplement?.value;
 const cards=[...(primary?.cards??stages.extract_local?.value?.cards??[]),...(extra?.cards??stages.discover_supplement?.value?.supplementalCandidates??[])];
 const pages=['inspect_primary','inspect_supplement','inspect_critical'].flatMap(k=>stages[k]?.value?.pages??[]);
 return measureSourceCoverage(state.sourceRegistry,state.input.destination,{reports,cards,inspection:{pages}});
}
