import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const child=fileURLToPath(new URL('./helpers/protected-restart-child.mjs',import.meta.url));

function exerciseRestart(t,interrupt){
 const dir=mkdtempSync(join(tmpdir(),'rihla-protected-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,'trip.sqlite');
 function run(phase,fingerprint=''){
  return JSON.parse(execFileSync(process.execPath,[child,path,phase,fingerprint],{encoding:'utf8',timeout:15000}));
 }
 const original=run('seed');
 const [visit,fixed]=original.journey.referencePlan.days[1].visits;
 assert.equal(original.revision,2);
 assert.equal(visit.start,600);
 assert.equal(fixed.kind,'protected');
 assert.equal(fixed.start,900);
 assert.ok(fixed.protectedActivityId);
 const fingerprint=run('preview');
 assert.deepEqual(run('rejectChanges',fingerprint),original);
 if(interrupt){
  const stopped=spawnSync(process.execPath,[child,path,'interruptAfterCommit',fingerprint],{encoding:'utf8',timeout:15000});
  assert.ifError(stopped.error);
  assert.equal(stopped.signal,'SIGKILL',stopped.stderr);
  assert.equal(stopped.stdout,'');
 }else{
  const receipt=run('commit',fingerprint);
  assert.deepEqual(receipt.trip,{id:original.id,revision:3});
  assert.equal(receipt.bookingExecuted,false);
 }

 const expected=structuredClone(original);
 expected.revision=3;
 const day=expected.journey.referencePlan.days[1];
 day.visits[0].start=720;
 day.legs[1].departAt='2026-12-23T12:00:00Z';
 day.legs[1].arriveAt='2026-12-23T12:20:00Z';
 assert.deepEqual(run('restore',fingerprint),expected);
}

test('protected appointment survives separate ledger processes for preview, rejection, approval and replay',t=>exerciseRestart(t,false));
test('protected appointment survives SIGKILL after edit commit before receipt delivery',t=>exerciseRestart(t,true));
