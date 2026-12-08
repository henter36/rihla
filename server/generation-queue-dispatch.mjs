// A scheduler may call tick independently of a traveler request.
// The owner store and coordinator must be the same trusted owner scope.
// Startup recovery is opt-in and the host must have stopped its prior workers.
// Take a single inventory: never scan and adopt active executions on each tick.
export function createGenerationQueueDispatch({store,generation,recoverInterruptedOnStartup=false}){
 if(recoverInterruptedOnStartup&&(typeof store.listGenerationRecoveryCandidates!=='function'||typeof generation.resumeQueued!=='function')){throw new Error('GENERATION_RECOVERY_DISABLED')}
 let active=false,runningId=null,startupIds=recoverInterruptedOnStartup?null:[];
 function select(){
  startupIds??=store.listGenerationRecoveryCandidates();
  if(startupIds.length){return {id:startupIds[0],recover:true}}
  return {id:store.nextGenerationQueuedId(),recover:false};
 }
 async function execute(id,recover){
  try{
   runningId=id;
   const draft=await (recover?generation.resumeQueued(id):generation.runQueued(id));
   return {status:draft?'draft_ready':'not_taken'};
  }catch(e){
   if(e?.code==='GENERATION_BUSY'){return {status:'busy'}}
   // No provider retry: the coordinator's durable ledger determines status.
   return {status:'attempt_failed'};
  }
 }
 return Object.freeze({
  isRunning:id=>runningId===id,
  isRecoveryQueued:id=>runningId!==id&&startupIds?.includes(id)===true&&generation.canResumeQueued?.(id)===true,
  async tick(){
   if(active)return {status:'busy'};
   active=true;
   try{
    const {id,recover}=select();
    if(!id)return {status:'idle'};
    const result=await execute(id,recover);
    if(recover&&result.status!=='busy'){startupIds.shift()}
    return result;
   }finally{active=false;runningId=null}
  }
 });
}
