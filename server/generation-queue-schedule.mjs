// Host-managed scheduler for trusted owner dispatches. The caller provides
// the scheduling interval; this module does not create accounts or providers.
const fail=()=>Object.assign(Error('GENERATION_SCHEDULER_INVALID'),{code:'GENERATION_SCHEDULER_INVALID'});
export function startGenerationQueueSchedule({dispatches,intervalMs,setTimer=setInterval,clearTimer=clearInterval}={}){
 if(!Array.isArray(dispatches)||dispatches.some(d=>typeof d?.tick!=='function')||!Number.isSafeInteger(intervalMs)||intervalMs<1||intervalMs>2147483647||typeof setTimer!=='function'||typeof clearTimer!=='function'){throw fail()}
 const workers=[...dispatches];
 let stopped=false,inFlight=null,last=null;
 async function cycle(){
  const counts={draftReady:0,idle:0,busy:0,notTaken:0,failed:0};
  for(const worker of workers){
   if(stopped)break;
   try{
    const result=await worker.tick();
    switch(result.status){
     case 'draft_ready':counts.draftReady++;break;
     case 'idle':counts.idle++;break;
     case 'busy':counts.busy++;break;
     case 'not_taken':counts.notTaken++;break;
     default:counts.failed++;
    }
   }catch{counts.failed++}
  }
  last=counts;
  return {...counts};
 }
 function tick(){
  if(stopped||inFlight)return inFlight??Promise.resolve(null);
  inFlight=Promise.resolve().then(cycle).finally(()=>{inFlight=null});
  return inFlight;
 }
 const handle=setTimer(()=>{void tick()},intervalMs);
 handle?.unref?.();
 void tick();
 return Object.freeze({
  tick,
  status:()=>last?{...last}:null,
  async stop(){
   if(!stopped){stopped=true;clearTimer(handle)}
   await inFlight;
  }
 });
}
