// Restricted server-side capability for an already accepted generation job.
// Never use this object for traveler HTTP requests or arbitrary mutations.
const methods=['nextGenerationQueuedId','takeGenerationQueue','readGenerationJob','checkpointGenerationProgress','completeGenerationJob','finishGeneration'];
const fail=()=>Object.assign(Error('GENERATION_WORKER_NOT_AUTHORIZED'),{code:'GENERATION_WORKER_NOT_AUTHORIZED'});
export function generationWorkerStore({store,ownerId,isAccountLive}={}){
 if(typeof ownerId!=='string'||!ownerId||typeof isAccountLive!=='function'||methods.some(name=>typeof store?.[name]!=='function')){throw fail()}
 return Object.freeze(Object.fromEntries(methods.map(name=>[name,(...args)=>{
  if(isAccountLive(ownerId)!==true){throw fail()}
  return store[name](...args);
 }])));
}
