// Synthetic administrative fixture. Same bearer session and authority for both services.
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openSessions} from './account-sessions.mjs';
import {createFixtureIdentity} from './admin-identity.mjs';
import {createAdminListener} from './admin-listener.mjs';
import {createLibraryFixture} from './library-fixture.mjs';
import {createSupportFixture} from './support-fixture.mjs';
import {openQualityLedger} from './quality-ledger.mjs';
import {createAdminMetricsHandler} from './admin-metrics-http.mjs';
import {usageStatus} from './provider-usage.mjs';
import {openGenerationQualityLedger} from './generation-quality-ledger.mjs';
import {createGenerationAuditService} from './generation-admin-audit.mjs';
import {createAdminGenerationHandler} from './admin-generation-http.mjs';
export function createAdminFixture({clock=()=>Date.parse('2027-01-03T12:00:00Z'),generationAudit}={}){
 const root=mkdtempSync(join(tmpdir(),'rihla-admin-http-'));
 let sessions,library,support,qualityLedger,generationLedger,closed=false;
 function cleanup(){
  if(closed)return;
  closed=true;
  try{library?.cleanup()}finally{try{support?.cleanup()}finally{try{sessions?.close()}finally{try{qualityLedger?.close()}finally{try{generationLedger?.close()}finally{rmSync(root,{recursive:true,force:true})}}}}}
 }
 try{
  sessions=openSessions(join(root,'sessions.sqlite'),{clock});
  const identity=createFixtureIdentity(sessions);
  library=createLibraryFixture({clock,identity});
  support=createSupportFixture({clock,identity});
  const combined=identity.provision(['library_editor','library_approver','support_dispatch','metrics_read']);
  const metricsReader=identity.provision(['metrics_read']);
  // The original fixtures each have an auditor; keep their identities distinct.
  const {auditor:libraryAuditor,...libraryAccounts}=library.accounts;
  const {auditor:supportAuditor,...supportAccounts}=support.accounts;
  const accounts={...libraryAccounts,...supportAccounts,libraryAuditor,supportAuditor,combined,metricsReader};
  qualityLedger=openQualityLedger(join(root,'quality.sqlite'));
  const metricsHandler=createAdminMetricsHandler({resolvePrincipal:identity.resolvePrincipal,qualityLedger,clock,readUsage:()=>usageStatus({RIHLA_USAGE_DB:join(root,'usage.sqlite')},clock())});
  if(!generationAudit){generationLedger=openGenerationQualityLedger(join(root,'generation-quality.sqlite'));generationAudit=createGenerationAuditService({ledger:generationLedger,clock});}
  const generationHandler=createAdminGenerationHandler({resolvePrincipal:identity.resolvePrincipal,service:generationAudit});
  const server=createAdminListener({libraryHandler:library.handle,supportHandler:support.handler,metricsHandler,generationHandler});
  server.once('close',cleanup);
  return {server,accounts,batch:library.batch,cleanup,disable(name){identity.disable(accounts[name].id)},removeRole(name){identity.removeRole(accounts[name].id)}};
 }catch(e){cleanup();throw e}
}
