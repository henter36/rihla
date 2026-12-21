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

test('independent processes stage, save and reopen a dated destination without another write or generation',t=>{
 const dir=sandbox(t);
 run(dir,'stage');
 run(dir,'save');
 run(dir,'verify');
});

test('restart at the expiry boundary cannot renew or consume a dated preview',t=>{
 const dir=sandbox(t);
 run(dir,'stage');
 run(dir,'expired');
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
