import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {openBackgroundProofDatabase} from '../server/unified-fixture-database.mjs';
import {datedFixtureAccess} from '../server/unified-dated-fixture-store.mjs';

const helper=fileURLToPath(new URL('./helpers/dated-restart-process.mjs',import.meta.url));
function sandbox(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-dated-restart-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 return dir;
}
function run(dir,phase){
 execFileSync(process.execPath,[helper,phase,dir],{timeout:30000,stdio:'pipe'});
}

// Inspect the committed ledger independently after every child has exited.
function ledger(dir){
 const db=openBackgroundProofDatabase(dir,{testOnly:true,reopen:true});
 try{
  db.exec('PRAGMA query_only=ON');
  return {
   states:db.prepare('SELECT status FROM owned_attempts').all().map(row=>row.status),
   trips:db.prepare('SELECT count(*) AS n FROM owned_trips').get().n,
   drafts:db.prepare('SELECT count(*) AS n FROM owned_generation_drafts').get().n
  };
 }finally{db.close()}
}

test('independent processes stage, save and reopen a dated destination without another write or generation',t=>{
 const dir=sandbox(t);
 run(dir,'stage');
 run(dir,'save');
 run(dir,'verify');
 assert.deepEqual(ledger(dir),{states:['saved'],trips:1,drafts:0});
});

test('restart at the expiry boundary cannot renew or consume a dated preview',t=>{
 const dir=sandbox(t);
 run(dir,'stage');
 const pending=ledger(dir);
 assert.deepEqual(pending,{states:['draft_ready'],trips:0,drafts:1});
 run(dir,'expired');
 assert.deepEqual(ledger(dir),pending);
});

test('persistent proof needs registered handle, explicit opt-in and fixed owner on every operation',t=>{
 const dir=sandbox(t);
 const db=openBackgroundProofDatabase(dir,{testOnly:true});
 t.after(()=>db.close());
 const opts={ownerId:'synthetic_owner',backgroundProof:true,assertAccess:()=>true};
 const denied={code:'UNIFIED_FIXTURE_MEMORY_REQUIRED'};
 assert.throws(()=>datedFixtureAccess(db,{...opts,backgroundProof:false}),denied);
 assert.throws(()=>datedFixtureAccess(db,{...opts,ownerId:'other'}),denied);
 const raw=new DatabaseSync(db.prepare('PRAGMA database_list').get().file);
 try{assert.throws(()=>datedFixtureAccess(raw,opts),denied)}finally{raw.close()}
 const access=datedFixtureAccess(db,opts);
 assert.deepEqual(access.list(),{trips:[]});
 db.exec("ATTACH DATABASE ':memory:' AS other");
 assert.throws(()=>access.list(),denied);
 assert.throws(()=>access.read('unused'),denied);
 assert.throws(()=>access.stage('unused'),denied);
});
