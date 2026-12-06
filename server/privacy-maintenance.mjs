// Opt-in scheduler for the isolated fixture. Synchronous maintenance
// calls are serialized by the event loop; no real accounts or production SLA.
const fail=code=>Object.assign(Error(code),{code});
const DAY=86400000;
const duration=x=>Number.isSafeInteger(x)&&x>=10&&x<=DAY;
export function startFixturePrivacyMaintenance({runner,backups,clock=Date.now,intervalMs=60000,backupEveryMs,setTimer=setInterval,clearTimer=clearInterval}={}){
 if(typeof runner?.run!=='function'||!duration(intervalMs)||typeof clock!=='function'||typeof setTimer!=='function'||typeof clearTimer!=='function'){throw fail('PRIVACY_MAINTENANCE_CONFIG_INVALID')}
 if(backupEveryMs!==undefined&&(!duration(backupEveryMs)||backupEveryMs<intervalMs||typeof backups?.create!=='function'||typeof backups?.prune!=='function')){throw fail('PRIVACY_MAINTENANCE_CONFIG_INVALID')}
 let stopped=false,lastBackup=null,lastRun=null;
 function tick(){
  if(stopped){return}
  let now;
  try{now=clock()}catch{now=null}
  if(!Number.isSafeInteger(now)||now<0||lastRun&&now<lastRun.at){lastRun={at:lastRun?.at??null,ok:false,completed:0,failed:0,backupCreated:false,backupsPruned:0};return}
  const result={at:now,ok:true,completed:0,failed:0,backupCreated:false,backupsPruned:0};
  try{
   const deletion=runner.run();
   result.completed=deletion.completed;result.failed=deletion.failed;
   if(deletion.failed){result.ok=false}
  }catch{result.ok=false}
  if(backups){
   try{
    result.backupsPruned=backups.prune();
    // Do not create new snapshots while deletion is failing.
    if(result.ok&&backupEveryMs!==undefined&&(lastBackup===null||now-lastBackup>=backupEveryMs)){
     backups.create();lastBackup=now;result.backupCreated=true;
    }
   }catch{result.ok=false}
  }
  lastRun=result;
 }
 const handle=setTimer(tick,intervalMs);
 handle?.unref?.();
 tick();
 return Object.freeze({
  status:()=>lastRun?{...lastRun}:null,
  stop(){
   if(!stopped){stopped=true;clearTimer(handle)}
  }
 });
}
