import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {webLab} from './day-edit-web-lab.mjs';
import fx from '../mobile/ui/unified-fixture-client.cjs';
import {createApiSource} from '../mobile/ui/api-source.cjs';

async function start(t){
 const lab=await webLab(t);
 const source=createApiSource(lab);
 const api=fx.fixtureApi(source);
 const draft=await api.start(lab.request);
 const {save}=fx.attemptView(draft,lab.request.requestId);
 const trip=await api.save(save);
 const day=trip.plan.suggestedProgram.days[1];
 const ids={requestId:randomUUID(),tripId:trip.id,dayId:day.id,baseRevision:trip.revision};
 const request={...ids,change:{kind:'replace',visitId:day.visits[0].id,reason:'rain'}};
 const preview=body=>source.post(fx.BASE+'/day-edits/preview',body);
 const decide=body=>source.post(fx.BASE+'/day-edits/decision',body);
 return {lab,api,request,trip,save,preview,decide,ids};
}
test('loopback: preview and approve can both lose their response without duplicating work',async t=>{
 const {lab,request,trip,save,preview,decide,ids}=await start(t);
 await preview(request);
 const proposal=await preview(request);
 assert.equal(proposal.status,'ready');
 const api=fx.fixtureApi(createApiSource(lab));
 assert.deepEqual(await api.read(trip.id),trip);
 const approval={...ids,decision:'approve',previewId:proposal.previewId,decisionId:randomUUID()};
 await decide(approval);
 const receipt=await decide(approval);
 assert.equal(receipt.revision,2);
 const saved=await api.read(trip.id);
 assert.equal(saved.revision,receipt.revision);
 assert.deepEqual(saved.plan.suggestedProgram.days[1],proposal.days[0]);
 assert.equal(saved.plan.estimatedCost,null);
 assert.deepEqual(await api.save(save),saved);
 assert.equal((await api.list()).trips.length,1);
 assert.deepEqual(lab.counts(),[1,1]);
});
test('loopback: rejecting or changing the decision cannot replace the saved trip',async t=>{
 const {api,request,trip,preview,decide,ids}=await start(t);
 const proposal=await preview(request);
 const rejection={...ids,decision:'reject',previewId:proposal.previewId,decisionId:randomUUID()};
 assert.equal((await decide(rejection)).status,'rejected');
 await assert.rejects(decide({...rejection,decision:'approve'}),{status:409,code:'REQUEST_CONFLICT'});
 assert.deepEqual(await api.read(trip.id),trip);
});
test('loopback: no model dispatch for missing token or client-supplied plans',async t=>{
 const {lab,preview,request}=await start(t);
 const bad=createApiSource({...lab,token:'invalid'});
 await assert.rejects(bad.post(fx.BASE+'/day-edits/preview',request),{status:401,code:'SESSION_NOT_LIVE'});
 await assert.rejects(preview({...request,days:[]}),{status:400,code:'INVALID_REQUEST'});
 lab.deny();
 await assert.rejects(preview(request),{status:403,code:'CONTEXT_NOT_AUTHORIZED'});
 assert.deepEqual(lab.counts(),[1,0]);
});
test('loopback: session expiry and withdrawn authorization between preview and decision',async t=>{
 const {lab,api,request,trip,preview,decide,ids}=await start(t);
 const proposal=await preview(request);
 const decision={...ids,decision:'approve',previewId:proposal.previewId,decisionId:randomUUID()};
 await assert.rejects(decide({...decision,days:proposal.days}),{status:400,code:'INVALID_REQUEST'});
 lab.deny();
 await assert.rejects(decide(decision),{status:403,code:'CONTEXT_NOT_AUTHORIZED'});
 assert.deepEqual(await api.read(trip.id),trip);
 lab.logout();
 await assert.rejects(decide(decision),{status:401,code:'SESSION_NOT_LIVE'});
});

test('cold start: discover the draft from the owner session only and retire it after save',async t=>{
 const lab=await webLab(t);
 const client=createApiSource(lab);
 const api=fx.fixtureApi(client);
 assert.deepEqual(await client.get('/lab/resume'),{drafts:[],edits:[]});
 const draft=await api.start(lab.request);
 const fresh=createApiSource({base:lab.base,token:lab.token});
 const recovered=await fresh.get('/lab/resume');
 assert.deepEqual(recovered,{drafts:[draft],edits:[]});
 assert.ok(!JSON.stringify(recovered).includes(lab.request.authorizationRef));
 await fx.fixtureApi(fresh).save(fx.attemptView(draft,draft.requestId).save);
 assert.deepEqual(await fresh.get('/lab/resume'),{drafts:[],edits:[]});
 assert.deepEqual(lab.counts(),[1,0]);
});
test('cold start: missing token and revoked permission cannot disclose pending work',async t=>{
 const lab=await webLab(t);
 await fx.fixtureApi(createApiSource(lab)).start(lab.request);
 await assert.rejects(createApiSource({...lab,token:'wrong'}).get('/lab/resume'),{status:401});
 lab.deny();
 await assert.rejects(createApiSource(lab).get('/lab/resume'),{status:403});
 lab.logout();
 await assert.rejects(createApiSource(lab).get('/lab/resume'),{status:401});
 assert.deepEqual(lab.counts(),[1,0]);
});
test('cold start: discover all previews without preselecting or replaying a decision',async t=>{
 const {lab,preview,request,decide,ids,api,trip}=await start(t);
 const first=await preview(request);
 const other=await preview({...request,requestId:randomUUID()});
 const fresh=createApiSource({base:lab.base,token:lab.token});
 const state=await fresh.get('/lab/resume');
 assert.deepEqual(new Set(state.edits),new Set([first,other]));
 assert.deepEqual(await api.read(trip.id),trip);
 await decide({...ids,decisionId:randomUUID(),previewId:first.previewId,decision:'approve'});
 assert.deepEqual(await fresh.get('/lab/resume'),{drafts:[],edits:[]});
 assert.equal((await api.read(trip.id)).revision,2);
 assert.deepEqual(lab.counts(),[1,2]);
});
