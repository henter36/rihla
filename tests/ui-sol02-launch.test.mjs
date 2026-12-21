import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {missingInputs,buildEnvironment,launchReview} from '../mobile/scripts/launch-sol02-review.mjs';
import {SECOND_RUN} from '../server/reference-whole-pilot-selection.mjs';
import {PATH} from '../mobile/ui/whole-pilot-review-client.cjs';

const env={RIHLA_REVIEW_CLAIM_SHA256:'a'.repeat(64),RIHLA_REVIEW_REPORT_SHA256:'b'.repeat(64)};
test('preflight requires both independent pins and the fixed pair, without judging contents',t=>{
 const dir=mkdtempSync(join(tmpdir(),'sol02-inputs-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const config={...env,RIHLA_REFERENCE_PILOT_DIR:dir};
 assert.deepEqual(missingInputs(config),[SECOND_RUN+'.claim.json',SECOND_RUN+'.json']);
 for(const suffix of ['.claim.json','.json'])writeFileSync(join(dir,SECOND_RUN+suffix),'invalid synthetic JSON');
 assert.deepEqual(missingInputs(config),[]);
 assert.deepEqual(missingInputs({RIHLA_REFERENCE_PILOT_DIR:dir}),Object.keys(env));
 assert.deepEqual(missingInputs({...config,RIHLA_REVIEW_REPORT_SHA256:'bad'}),['RIHLA_REVIEW_REPORT_SHA256']);
});
test('check command reports names without printing private paths or pins',()=>{
 const launcher=fileURLToPath(new URL('../mobile/scripts/launch-sol02-review.mjs',import.meta.url));
 const path='synthetic-private-directory';
 const run=spawnSync(process.execPath,[launcher,'--check'],{encoding:'utf8',env:{...env,RIHLA_REFERENCE_PILOT_DIR:path}});
 assert.equal(run.status,1);
 assert.match(run.stderr,/RIHLA_REFERENCE_PILOT_DIR/);
 for(const sensitive of [path,...Object.values(env)])assert.ok(!(run.stdout+run.stderr).includes(sensitive));
});
test('export uses operator mode without passing provider or review settings into Expo',()=>{
 const build=buildEnvironment({...env,PATH:'test',OPENAI_API_KEY:'private',EXPO_PUBLIC_TOKEN:'private',EXPO_PUBLIC_RIHLA_APP_MODE:'traveler'});
 assert.equal(build.PATH,'test');
 assert.equal(build.EXPO_PUBLIC_RIHLA_APP_MODE,'operator-review');
 assert.equal(build.EXPO_NO_DOTENV,'1');
 for(const key of [...Object.keys(env),'OPENAI_API_KEY','EXPO_PUBLIC_TOKEN'])assert.ok(!Object.hasOwn(build,key));
});
test('launch serves only the temporary site and closes both resources exactly once',async t=>{
 let root,closed=0;
 const host={listen:async()=>'http://127.0.0.1:8789'+PATH,close:()=>{closed++}};
 const session=await launchReview(host,dir=>{
  root=dir;
  writeFileSync(join(dir,'index.html'),'local review');
 });
 t.after(session.close);
 assert.equal(await (await fetch(session.origin)).text(),'local review');
 await Promise.all([session.close(),session.close()]);
 assert.equal(closed,1);
 assert.equal(existsSync(root),false);
});
test('failed web export cleans up without starting the reader',async()=>{
 let root,listened=false,closed=false;
 const host={listen:()=>{listened=true},close:()=>{closed=true}};
 await assert.rejects(launchReview(host,dir=>{root=dir;throw new Error('export failed')}),/export failed/);
 assert.equal(listened,false);
 assert.equal(closed,true);
 assert.equal(existsSync(root),false);
});
