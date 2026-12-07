// Durable progress must not serialize provider results or source page bodies.
// This projection is diagnostic evidence, not a replayable journey state.
const PROVIDERS=new Set(['provider:discovery','provider:primary_review','provider:supplement_discovery','provider:supplement_review','provider:critical_review']);
const STAGES=new Set([...PROVIDERS,'extract_local','review_primary','inspect_primary','reconcile_primary','discover_supplement','review_supplement','inspect_supplement','reconcile_final','reconcile_targeted_review','inspect_critical','reconcile_critical']);
const STATES=new Set(['created','running','completed','blocked']);
const STEP_STATES=new Set(['started','completed','failed']);
const stamp=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000;
const fail=()=>Object.assign(Error('GENERATION_PROGRESS_INVALID'),{code:'GENERATION_PROGRESS_INVALID'});
function stageEntry(name,step){
 if(!STAGES.has(name)||!STEP_STATES.has(step?.status)||!stamp(step.startedAt)){throw fail()}
 if(step.status==='completed'&&(!stamp(step.completedAt)||step.completedAt<step.startedAt)){throw fail()}
 return {name,status:step.status,startedAt:step.startedAt,...(step.status==='completed'?{completedAt:step.completedAt}:{})};
}
export function projectJourneyProgress(state){
 if(state?.version!==1||!STATES.has(state.status)||!stamp(state.createdAt)||!state.stages||Array.isArray(state.stages)||typeof state.stages!=='object'){throw fail()}
 const stages=Object.entries(state.stages).map(([name,step])=>stageEntry(name,step));
 return {version:1,createdAt:state.createdAt,status:state.status,stages};
}
export function validateJourneyProgressAdvance(previous,next){
 if(!previous)return;
 if(previous.createdAt!==next.createdAt||previous.status==='completed'||previous.status==='blocked'){throw fail()}
 const byName=new Map(next.stages.map(s=>[s.name,s]));
 for(const prior of previous.stages){
  const step=byName.get(prior.name);
  if(!step||step.startedAt!==prior.startedAt){throw fail()}
  if(prior.status!=='started'&&(step.status!==prior.status||step.completedAt!==prior.completedAt)){throw fail()}
 }
}
export function journeyProgressStage(progress){
 if(!progress)return 'acceptance';
 const latest=progress.stages.at(-1)?.name;
 if(progress.status==='completed')return 'planning';
 if(!latest||['provider:discovery','extract_local','discover_supplement','provider:supplement_discovery'].includes(latest))return 'discovery';
 return 'verification';
}
