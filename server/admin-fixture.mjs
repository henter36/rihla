// Synthetic administrative fixture. Same bearer session and authority for both services.
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openSessions} from './account-sessions.mjs';
import {createFixtureIdentity} from './admin-identity.mjs';
import {createAdminListener} from './admin-listener.mjs';
import {createLibraryFixture} from './library-fixture.mjs';
import {createSupportFixture} from './support-fixture.mjs';
export function createAdminFixture({clock=()=>Date.parse('2027-01-03T12:00:00Z')}={}){
 const root=mkdtempSync(join(tmpdir(),'rihla-admin-http-'));
 let sessions,library,support,closed=false;
 function cleanup(){
  if(closed)return;
  closed=true;
  try{library?.cleanup()}finally{try{support?.cleanup()}finally{try{sessions?.close()}finally{rmSync(root,{recursive:true,force:true})}}}
 }
 try{
  sessions=openSessions(join(root,'sessions.sqlite'),{clock});
  const identity=createFixtureIdentity(sessions);
  library=createLibraryFixture({clock,identity});
  support=createSupportFixture({clock,identity});
  const combined=identity.provision(['library_editor','library_approver','support_dispatch']);
  // The original fixtures each have an auditor; keep their identities distinct.
  const {auditor:libraryAuditor,...libraryAccounts}=library.accounts;
  const {auditor:supportAuditor,...supportAccounts}=support.accounts;
  const accounts={...libraryAccounts,...supportAccounts,libraryAuditor,supportAuditor,combined};
  const server=createAdminListener({libraryHandler:library.handle,supportHandler:support.handler});
  server.once('close',cleanup);
  return {server,accounts,batch:library.batch,cleanup,disable(name){identity.disable(accounts[name].id)},removeRole(name){identity.removeRole(accounts[name].id)}};
 }catch(e){cleanup();throw e}
}
