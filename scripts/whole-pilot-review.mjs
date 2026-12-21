// Run interactively on the operator machine after npm run build.
// Provide the existing absolute RIHLA_REFERENCE_PILOT_DIR and independent
// RIHLA_REVIEW_CLAIM_SHA256 and RIHLA_REVIEW_REPORT_SHA256 pins via environment.
import {createWholePilotReviewServer} from '../server/reference-whole-pilot-review-http.mjs';
import {SECOND_RUN} from '../server/reference-whole-pilot-selection.mjs';

async function start(){
 if(!process.stdout.isTTY)throw new Error('PRIVATE_TERMINAL_REQUIRED');
 const host=createWholePilotReviewServer({
  env:{RIHLA_WHOLE_PILOT_RUN:SECOND_RUN,RIHLA_PLAN_MODEL:'gpt-6.2-sol',
   RIHLA_REFERENCE_PILOT_DIR:process.env.RIHLA_REFERENCE_PILOT_DIR},
  claimSha256:process.env.RIHLA_REVIEW_CLAIM_SHA256,
  reportSha256:process.env.RIHLA_REVIEW_REPORT_SHA256,expectedTransport:'configured_provider'
 });
 try{
  const url=await host.listen();
  const stop=()=>host.close();
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
  console.log('Sol-02 review only. GET',url);
  console.log('Private session for this terminal only. Authorization: Bearer',host.token);
 }catch(error){await host.close();throw error}
}
try{await start()}catch{
 console.error('Review unavailable. Check private terminal, directory and independent pins.');
 process.exitCode=1;
}
