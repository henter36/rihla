// A scheduler may call tick independently of a traveler request.
// The owner store and coordinator must be the same trusted owner scope.
export function createGenerationQueueDispatch({store,generation}){
 let active=false,runningId=null;
 return Object.freeze({
  isRunning:id=>runningId===id,
  async tick(){
   if(active)return {status:'busy'};
   active=true;
   try{
    const id=store.nextGenerationQueuedId();
    if(!id)return {status:'idle'};
    try{
     runningId=id;
     const draft=await generation.runQueued(id);
     return {status:draft?'draft_ready':'not_taken'};
    }catch(e){
     if(e?.code==='GENERATION_BUSY')return {status:'busy'};
     // No provider retry: the coordinator's durable ledger determines status.
     return {status:'attempt_failed'};
    }
   }finally{active=false;runningId=null}
  }
 });
}
