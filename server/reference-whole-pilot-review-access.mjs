// #603: operator-only review of the already recorded public Sol-02 case.
// No route, start operation, provider, or trip ledger. Digest pins come
// from the operator's independent record, never from a client or these files.
import {WHOLE_PILOT_WEB_OWNER} from './reference-whole-pilot-web-access.mjs';
import {SECOND_ID,SECOND_RUN,selectWholePilot} from './reference-whole-pilot-selection.mjs';
import {wholePilotDirectory,readWholePilotArtifacts} from './reference-whole-pilot-artifacts.mjs';
import {projectWholeReferenceReviewOnly} from './reference-whole-pilot-replay.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const pinned=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);

export function createWholePilotReviewAccess({env={},ownerId,authorize,claimSha256,reportSha256,expectedTransport}={}){
 if(ownerId!==WHOLE_PILOT_WEB_OWNER||typeof authorize!=='function'){throw fail('PILOT_WEB_OPERATOR_REQUIRED')}
 const config={...env};
 if(selectWholePilot(config).runId!==SECOND_RUN||!pinned(claimSha256)||!pinned(reportSha256)||
  !['configured_provider','injected_test'].includes(expectedTransport)){throw fail('PILOT_REVIEW_CONTEXT_REQUIRED')}
 const requireOwner=()=>{
  if(authorize(ownerId)!==true){throw fail('PILOT_WEB_OPERATOR_REQUIRED')}
 };
 requireOwner();
 const directory=wholePilotDirectory(config);
 config.RIHLA_REFERENCE_PILOT_DIR=directory;
 function read(requestId){
  requireOwner();
  if(requestId!==SECOND_ID){throw fail('PILOT_WEB_CONTEXT_MISMATCH')}
  if(wholePilotDirectory(config)!==directory){throw fail('PILOT_WEB_DIRECTORY_CHANGED')}
  const {claimText,reportText}=readWholePilotArtifacts(config);
  const result=projectWholeReferenceReviewOnly(claimText,reportText,{env:config,claimSha256,reportSha256,expectedTransport});
  requireOwner();
  return result;
 }
 return Object.freeze({read});
}
