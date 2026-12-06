import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {startFixturePrivacyMaintenance} from '../server/privacy-maintenance.mjs';
import {createOwnedSessionFixture} from '../server/owned-session-fixture.mjs';
import {PRIVACY_GRACE_MS} from '../server/privacy-requests.mjs';
const start=Date.parse('2027-01-01T08:00:00Z');
function timers(){
 let fire,cleared=0;
 const handle={unref(){}};
 return {setTimer(fn){fire=fn;return handle},clearTimer(value){assert.equal(value,handle);cleared++},tick(){fire()},get cleared(){return cleared}};
}
test('maintenance schedules retry, expiry purge and backups without exposing error details',()=>{
 const timer=timers();let now=start,fail=true,created=0,pruned=0;
 const scheduler=startFixturePrivacyMaintenance({runner:{run(){if(fail){throw Error('private failure')}return {completed:1,failed:0}}},backups:{prune(){pruned++;return 0},create(){created++}},clock:()=>now,intervalMs:10,backupEveryMs:100,setTimer:timer.setTimer,clearTimer:timer.clearTimer});
 assert.equal(scheduler.status().ok,false);assert.equal(created,0);assert.equal(pruned,1);
 fail=false;now+=10;timer.tick();
 assert.equal(scheduler.status().completed,1);assert.equal(created,1);
 now+=99;timer.tick();assert.equal(created,1);
 now++;timer.tick();assert.equal(created,2);
 scheduler.stop();scheduler.stop();timer.tick();
 assert.equal(timer.cleared,1);assert.equal(created,2);
 assert.ok(!JSON.stringify(scheduler.status()).includes('private failure'));
});
test('opt-in session fixture automatically executes a due deletion on scheduled tick and stops on close',async t=>{
 let now=start;const timer=timers();
 const f=createOwnedSessionFixture({privacyClock:()=>now,maintenance:{intervalMs:10,setTimer:timer.setTimer,clearTimer:timer.clearTimer}});
 f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 t.after(()=>new Promise(resolve=>f.server.close(resolve)));
 const [a,b]=f.accounts,base='http://127.0.0.1:'+f.server.address().port;
 const call=(account,path,method='GET',body)=>fetch(base+path,{method,headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const r=await call(a,'/me/privacy/requests','POST',{kind:'delete',confirm:true});assert.equal(r.status,202);
 now+=PRIVACY_GRACE_MS-1;timer.tick();assert.equal(f.maintenanceStatus().completed,0);
 assert.equal((await call(a,'/trips')).status,200);
 now++;timer.tick();assert.equal(f.maintenanceStatus().completed,1);
 assert.equal((await call(a,'/trips')).status,401);
 assert.equal((await call(b,'/trips')).status,200);
});
