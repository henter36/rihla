import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createVisitHoursDispatcher} from '../server/visit-hours-provider-dispatch.mjs';
import {visitHoursTaskDefinition,visitHoursInput} from '../server/visit-hours-task-definition.mjs';
import {openUsageLedger} from '../server/provider-usage.mjs';
import {DatabaseSync} from 'node:sqlite';
import {createVisitHoursRefresh} from '../server/visit-hours-task-bridge.mjs';
import {initializeWishlistEvidence,wishlistEvidenceAccess,wishlistCandidate} from '../server/wishlist-evidence.mjs';

const zone='Europe/Madrid',dates=['2027-01-01','2027-01-02'];
const item={id:'w1',title:'Museo',place:'Calle Mayor 1, Madrid',source:'discovery',note:'private note',candidateId:'private candidate',duration:45};
const raw={status:'completed',output:[{type:'web_search_call',status:'completed'}],usage:{input_tokens:70,output_tokens:40}};
const env={OPENAI_API_KEY:'synthetic-only',OPENAI_MODEL:'fixture-model',RIHLA_OPENAI_DAILY_LIMIT:'2'};

function fixture(t,{authorize,settle,fetcher,resolvePlace,limit='2'}={}){
 const dir=mkdtempSync(join(tmpdir(),'rihla-hours-dispatch-'));
 const ledger=openUsageLedger(join(dir,'usage.sqlite'));
 t.after(()=>{ledger.close();rmSync(dir,{recursive:true,force:true})});
 const trip={id:'trip-A',revision:3,days:dates.map(date=>({date,zone}))};
 const list={tripId:trip.id,revision:5,items:[{...item}]};
 const calls=[],reservations=[],settlements=[];
 const store={get:id=>id===trip.id?trip:null,readWishlist:id=>id===trip.id?list:null};
 const policy={
  async authorizeAndReserve(request){
   reservations.push(request);
   const grant={runId:'trusted-run-'+reservations.length,binding:request.binding,
    locationAuthorized:true,sourceDataAuthorized:true,budgetReserved:true};
   return authorize?authorize(request,grant,{trip,list}):grant;
  },
  async settle(record){settlements.push(record);return settle?settle(record):true}
 };
 const transport=async(url,options)=>{
  calls.push({url,body:JSON.parse(options.body),redirect:options.redirect});
  return fetcher?fetcher(url,options):{ok:true,json:async()=>raw};
 };
 const settings={...env,RIHLA_OPENAI_DAILY_LIMIT:limit};
 const readPlace=resolvePlace??(()=>({title:item.title,place:item.place}));
 const options={enabled:true,store,readPlace,policy,env:settings,ledger,fetcher:transport};
 const dispatch=createVisitHoursDispatcher(options);
 const request={scope:{tripId:trip.id,wishlistItemId:item.id,locationConsent:true},
  definition:visitHoursTaskDefinition(),input:visitHoursInput(item,dates,zone)};
 const attempts=()=>ledger.status(settings).providers.find(row=>row.provider==='openai').attempts;
 return {dispatch,request,calls,reservations,settlements,trip,list,attempts,options};
}

test('owner-bound dispatcher makes a single metered request using only the approved task inputs',async t=>{
 const f=fixture(t);
 const response=await f.dispatch(f.request);
 assert.equal(f.calls.length,1);
 assert.equal(f.calls[0].url,'https://api.openai.com/v1/responses');
 assert.equal(f.calls[0].redirect,'error');
 const body=f.calls[0].body;
 assert.equal(body.model,env.OPENAI_MODEL);
 assert.equal(body.store,false);
 assert.equal(body.tool_choice,'required');
 assert.deepEqual(JSON.parse(body.input),f.request.input);
 assert.deepEqual(body.text.format,f.request.definition.format);
 assert.equal(body.instructions,f.request.definition.instructions);
 assert.equal(JSON.stringify(body).includes('private note'),false);
 assert.equal(JSON.stringify(body).includes('trip-A'),false);
 assert.deepEqual(f.reservations[0].limits,{model:body.model,maxToolCalls:body.max_tool_calls,maxOutputTokens:body.max_output_tokens});
 const {nonce,...bound}=f.reservations[0].binding;
 assert.match(nonce,/^[0-9a-f-]{36}$/);
 assert.deepEqual(bound,{tripId:'trip-A',wishlistItemId:'w1',tripRevision:3,wishlistRevision:5,fingerprint:f.request.definition.fingerprint});
 assert.equal(response.runId,'trusted-run-1');
 assert.deepEqual(response.identity,{task:f.request.definition.task,version:f.request.definition.version,fingerprint:f.request.definition.fingerprint});
 assert.deepEqual(response.raw,raw);
 assert.equal(f.attempts(),1);
 assert.equal(f.settlements[0].outcome,'response');
 assert.equal(f.settlements[0].usage.searchCalls,1);
 assert.equal(f.settlements[0].usage.inputTokens,70);
});

test('no default live capability, no dispatch with omitted policy or ledger',t=>{
 const {options}=fixture(t);
 for(const patch of [{enabled:false},{ledger:null},{policy:null},{readPlace:null},{env:{...env,RIHLA_OPENAI_DAILY_LIMIT:'0'}}]){
  assert.throws(()=>createVisitHoursDispatcher({...options,...patch}),{code:'VISIT_HOURS_DISPATCH_DISABLED'});
 }
});

test('foreign trip or wish, forged input and wrong definition fail before budget and provider',async t=>{
 const f=fixture(t);
 for(const scope of [{...f.request.scope,tripId:'other'},{...f.request.scope,wishlistItemId:'other'}]){
  await assert.rejects(f.dispatch({...f.request,scope}),{code:'VISIT_HOURS_SCOPE_INVALID'});
 }
 const input={...f.request.input,dates:['2027-02-01']};
 await assert.rejects(f.dispatch({...f.request,input}),{code:'VISIT_HOURS_SCOPE_CHANGED'});
 const definition={...f.request.definition,version:99};
 await assert.rejects(f.dispatch({...f.request,definition}),{code:'VISIT_HOURS_SCOPE_INVALID'});
 assert.deepEqual([f.reservations.length,f.calls.length,f.attempts()],[0,0,0]);
});

test('local definition is reconstructed; caller instructions and format cannot override it',async t=>{
 const f=fixture(t);
 await f.dispatch({...f.request,definition:{...f.request.definition,instructions:'bad',format:{}}});
 assert.equal(f.calls[0].body.instructions,f.request.definition.instructions);
 assert.deepEqual(f.calls[0].body.text.format,f.request.definition.format);
});

test('all three authorization decisions and exact binding are mandatory',async t=>{
 const denials=[{locationAuthorized:false},{sourceDataAuthorized:false},{budgetReserved:false},{runId:''},
  {binding:{tripId:'other'}}];
 let i=0;
 const f=fixture(t,{authorize:(_request,grant)=>({...grant,...denials[i++]})});
 for(let j=0;j<denials.length;j++){
  await assert.rejects(f.dispatch(f.request),{code:'VISIT_HOURS_AUTHORIZATION_REQUIRED'});
 }
 assert.deepEqual([f.calls.length,f.attempts(),f.settlements.length],[0,0,0]);
});

test('explicit consent is passed to trusted policy, not inferred from a source or sent to the model',async t=>{
 const f=fixture(t,{authorize:(request,grant)=>({...grant,locationAuthorized:request.locationConsent===true})});
 await assert.rejects(f.dispatch({...f.request,scope:{...f.request.scope,locationConsent:false}}),{code:'VISIT_HOURS_AUTHORIZATION_REQUIRED'});
 assert.equal(f.reservations[0].locationConsent,false);
 await f.dispatch(f.request);
 assert.equal(JSON.stringify(f.calls[0].body).includes('locationConsent'),false);
});

test('a changed wishlist during the reservation stops transport and settles the reservation',async t=>{
 const f=fixture(t,{authorize:(_request,grant,{list})=>{list.revision++;return grant}});
 await assert.rejects(f.dispatch(f.request),{code:'VISIT_HOURS_SCOPE_CHANGED'});
 assert.deepEqual([f.calls.length,f.attempts()],[0,0]);
 assert.deepEqual(f.settlements,[{runId:'trusted-run-1',outcome:'failed',usage:null}]);
});

test('global daily quota still applies after a trip reservation and no retry occurs',async t=>{
 const f=fixture(t,{limit:'1'});
 await f.dispatch(f.request);
 await assert.rejects(f.dispatch(f.request),{code:'PROVIDER_DAILY_LIMIT_REACHED'});
 assert.deepEqual([f.calls.length,f.attempts()],[1,1]);
 assert.deepEqual(f.settlements.map(record=>record.outcome),['response','failed']);
});

test('uncertain provider outcome is metered, settled once and never repeated',async t=>{
 const f=fixture(t,{fetcher:async()=>{throw new Error('network timeout')}});
 await assert.rejects(f.dispatch(f.request),{code:'PROVIDER_UNAVAILABLE'});
 assert.deepEqual([f.calls.length,f.attempts()],[1,1]);
 assert.deepEqual(f.settlements,[{runId:'trusted-run-1',outcome:'failed',usage:null}]);
});

test('successful response cannot be returned if its trip reservation fails settlement',async t=>{
 const f=fixture(t,{settle:()=>false});
 await assert.rejects(f.dispatch(f.request),{code:'VISIT_HOURS_SETTLEMENT_REQUIRED'});
 assert.deepEqual([f.calls.length,f.attempts(),f.settlements.length],[1,1,1]);
});

test('wishlist refresh uses metered dispatcher and source bridge, then reuses saved evidence without another request',async t=>{
 const now=Date.parse('2026-12-18T08:00:00Z');
 const url='https://museo.example/horario',cited={basis:'source_reported',citations:[{url,quote:'10:00–12:00'}]};
 const value={schemaVersion:1,place:{name:item.title,address:item.place,identity:cited},timeZone:zone,
  days:dates.map(date=>({date,kind:'regular',kindBasis:cited,status:'open',openingStart:600,openingEnd:720,hours:cited}))};
 const response={status:'completed',output:[{type:'web_search_call',status:'completed',action:{sources:[{url}]}},
  {type:'message',content:[{type:'output_text',text:JSON.stringify(value),annotations:[]}]}]};
 const f=fixture(t,{limit:'1',fetcher:async()=>({ok:true,json:async()=>response})});
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE owned_wishlists(owner_id TEXT,trip_id TEXT,revision INTEGER,body TEXT)');
 db.prepare('INSERT INTO owned_wishlists VALUES(?,?,?,?)').run('owner-A',f.trip.id,f.list.revision,JSON.stringify(f.list.items));
 initializeWishlistEvidence(db,true);
 const evidence=wishlistEvidenceAccess(db,'owner-A',{owned:true});
 const refresh=createVisitHoursRefresh({dispatch:f.dispatch,clock:()=>now});
 const args={trip:f.trip,wishlist:f.list,evidence,now,tripLocationConsent:false,refresh,
  input:{baseRevision:f.trip.revision,wishlistRevision:f.list.revision,wishlistItemId:item.id,locationConsent:true}};
 const result=await wishlistCandidate(args);
 assert.equal(result.status,'refreshed');
 assert.deepEqual(result.candidate.openingWindows,dates.map(date=>({date,start:600,end:720})));
 const again=await wishlistCandidate({...args,now:now+3600000});
 assert.equal(again.status,'fresh');
 assert.deepEqual([f.calls.length,f.reservations.length,f.settlements.length,f.attempts()],[1,1,1,1]);
});

test('a saved ID-only wish can use a trusted transient projection; no placeholder or stored Google details are required',async t=>{
 const f=fixture(t,{resolvePlace:scope=>{
  assert.equal(scope.wishlistItemId,item.id);
  return {title:item.title,place:item.place};
 }});
 f.list.items[0]={id:item.id,source:'discovery'};
 await f.dispatch(f.request);
 assert.deepEqual(JSON.parse(f.calls[0].body.input).place,{title:item.title,place:item.place});
 assert.deepEqual(f.list.items[0],{id:item.id,source:'discovery'});
});
test('a missing request-local projection blocks before reservation',async t=>{
 const f=fixture(t,{resolvePlace:()=>null});
 await assert.rejects(f.dispatch(f.request),{code:'VISIT_HOURS_PLACE_REQUIRED'});
 assert.deepEqual([f.reservations.length,f.calls.length,f.attempts()],[0,0,0]);
});

test('a grant reused for another call, even at the same revisions, cannot dispatch',async t=>{
 let first;
 const f=fixture(t,{authorize:(_request,grant)=>{first??=grant;return first}});
 await f.dispatch(f.request);
 await assert.rejects(f.dispatch(f.request),{code:'VISIT_HOURS_AUTHORIZATION_REQUIRED'});
 assert.deepEqual([f.calls.length,f.attempts()],[1,1]);
});
