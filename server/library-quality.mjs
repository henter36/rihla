// Deterministic, local review assistant. No model calls, network, user
// data, source trust verdicts, writes or autonomous approvals.
const DAY=86400000;
const norm=x=>x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const severity={high:3,medium:2,low:1};
const priority={SOURCE_PERMISSION_ENDING:1,OBSERVATION_EXPIRING:2,UNVERIFIED_OBSERVATION:3,POSSIBLE_IDENTITY_MATCH:4,NO_DISPLAYABLE_IMAGE:6,SESSION_TIMING_REVIEW:4};
export function diagnoseLibrary({now,items,policies,imageCoverage,workflow,rejectionReasons}){
 const findings=[],groups=new Map(),timingGroups=new Map(),sources=new Map(policies.map(p=>[p.id,{policyId:p.id,host:p.host,permissionExpiresAt:new Date(p.until).toISOString(),observations:0,venues:0,sessions:0,verified:0,excluded:0,expiring:0,imageCovered:imageCoverage?0:null}]));
 const totals={observations:items.length,venues:0,sessions:0,verified:0,excluded:0,expiring:0,imageCovered:imageCoverage?0:null};
 function add(code,level,item,action,detail={}){
  findings.push({code,severity:level,itemId:item.id,kind:item.kind,name:item.name,policyId:item.policyId,action,requiresHumanReview:true,...detail});
 }
 for(const item of items){
  const s=sources.get(item.policyId);if(!s)continue;
  s.observations++;const kind=item.kind==='venue'?'venues':'sessions';s[kind]++;totals[kind]++;
  if(item.verified){s.verified++;totals.verified++}
  if(item.excluded){s.excluded++;totals.excluded++}
  if(imageCoverage&&item.imageCovered){s.imageCovered++;totals.imageCovered++}
  const remaining=item.expiresAt-now;
  if(remaining<=3*DAY){s.expiring++;totals.expiring++;add('OBSERVATION_EXPIRING','high',item,'recheck_source_observation',{expiresAt:new Date(item.expiresAt).toISOString()})}
  if(!item.excluded&&!item.verified)add('UNVERIFIED_OBSERVATION','medium',item,'review_current_source_evidence');
  if(imageCoverage&&!item.excluded&&!item.imageCovered)add('NO_DISPLAYABLE_IMAGE','low',item,'review_licensed_image_options');
  // Names only suggest a review. Same-name branches and different sessions
  // are not silently treated as duplicate entities.
  if(item.kind==='session'){
   const k=JSON.stringify([item.destination,item.parentIdentity,item.date,norm(item.name)]);
   let g=timingGroups.get(k);if(!g){g=[];timingGroups.set(k,g)}g.push(item);
  }
  const names=item.kind==='venue'?[item.name,...item.aliases]:[item.name];
  const location=item.kind==='venue'?[item.destination,norm(item.city),norm(item.country)]:[item.destination,item.parentIdentity,item.date,item.zone,item.start,item.end];
  for(const name of new Set(names.map(norm))){
   const k=JSON.stringify([item.kind,...location,name]);
   let g=groups.get(k);if(!g){g={first:item,alternatives:new Map()};groups.set(k,g)}
   const identity=item.canonicalId??item.id;
   if(!g.alternatives.has(identity))g.alternatives.set(identity,item);
  }
 }
 // Different zones or overlapping non-identical windows at the same
 // reviewed venue/date/name are leads only. Distinct nonoverlapping sessions
 // are normal. Emit at most one representative lead per group.
 for(const g of timingGroups.values()){
  if(g.length<2)continue;
  g.sort((a,b)=>a.zone.localeCompare(b.zone)||a.start.localeCompare(b.start)||a.end.localeCompare(b.end)||a.id.localeCompare(b.id));
  const first=g[0],differentZone=g.find(x=>x.zone!==first.zone);
  let pair=differentZone?[first,differentZone]:null,max=first;
  if(!pair)for(const x of g.slice(1)){
   if(x.start<max.end&&(x.start!==max.start||x.end!==max.end)){pair=[max,x];break}
   if(x.end>max.end)max=x;
  }
  if(pair)add('SESSION_TIMING_REVIEW','medium',pair[0],'compare_session_windows_without_merging',{candidateIds:[pair[1].id],identityConfirmed:false,windows:pair.map(x=>({date:x.date,zone:x.zone,start:x.start,end:x.end}))});
 }
 const seenPairs=new Set();
 for(const {alternatives} of groups.values()){
  if(alternatives.size<2)continue;
  // Linear rather than all-pairs explosion. Same-name clusters are leads,
  // not a confidence score; at most 5 representative alternatives per lead.
  const a=[...alternatives.values()].sort((x,y)=>x.id.localeCompare(y.id));
  const ids=a.map(x=>x.id),pair=ids.slice(0,6).join('|');
  if(seenPairs.has(pair))continue;seenPairs.add(pair);
  add('POSSIBLE_IDENTITY_MATCH','medium',a[0],'compare_exact_branch_or_session',{candidateIds:ids.slice(1,6),candidateCount:a.length,identityConfirmed:false});
 }
 for(const p of policies)if(p.until>now&&p.until-now<=7*DAY)findings.push({code:'SOURCE_PERMISSION_ENDING',severity:'high',policyId:p.id,action:'review_source_permission',expiresAt:new Date(p.until).toISOString(),requiresHumanReview:true});
 findings.sort((a,b)=>severity[b.severity]-severity[a.severity]||priority[a.code]-priority[b.code]||(a.itemId??a.policyId).localeCompare(b.itemId??b.policyId));
 return {status:'library_quality_review',generatedAt:new Date(now).toISOString(),totals,sources:[...sources.values()].sort((a,b)=>a.policyId.localeCompare(b.policyId)),workflow,rejectionReasons,findings:findings.slice(0,200),findingCount:findings.length,truncated:findings.length>200,imageCoverage:imageCoverage?'configured':'unknown_not_configured',canApprove:false,canPublish:false,externalVerificationPerformed:false,semantics:'review_priorities_not_source_trust_or_venue_quality'};
}
