import test from 'node:test';
import assert from 'node:assert/strict';
import {replayConsultedSourceCandidates} from '../server/research-model-first-source-replay.mjs';
import {parseResearch} from '../server/providers.mjs';

const date='2026-12-22',root='https://agenda.example.org/',url=root+'show',hosts=new Set(['agenda.example.org']);
const input={destination:'Madrid',startDate:date,endDate:date,preferences:'Local events',planning:{basePlace:'Base',zone:'Europe/Madrid',mode:'walk',start:540,end:1200}};
const event={name:'Evening concert',place:'Cultural hall',kind:'event',description:'Synthetic event',quote:'Untrusted model quote',date,start:'17:00',end:'18:30',priceText:null,bookingUrl:null,scheduleType:'fixed',dateFrom:null,dateTo:null,weekdays:[],excludedDates:[],visitMinutes:90,dateEvidence:date,hoursEvidence:'17:00–18:30',recurrenceEvidence:null,durationEvidence:'90 minutes',exclusionsEvidence:null,sourceUrl:url,visitProposal:null,scheduleProposal:{date,start:1020}};
const response=(activities,urls=[url])=>({status:'completed',output:[{type:'web_search_call',status:'completed',action:{sources:urls.map(url=>({url}))}},{type:'message',content:[{type:'output_text',text:JSON.stringify({schemaVersion:3,activities}),annotations:[]}]}]});
const structured=(overrides={})=>'<script type="application/ld+json">'+JSON.stringify({'@context':'https://schema.org','@type':'Event',name:event.name,location:{'@type':'Place',name:event.place},startDate:date+'T17:00:00+01:00',endDate:date+'T18:30:00+01:00',eventStatus:'https://schema.org/EventScheduled',...overrides})+'</script>';
const page=(url,html)=>({url,html,format:'html',retrievedAt:'2026-12-10T18:00:00Z'});
const replay=(raw,fetchPage)=>replayConsultedSourceCandidates(raw,input,{hosts,fetchPage});

test('offline replay reads only exact approved URLs observed in completed search and never treats a link as a citation',async()=>{
 const raw=response([event,{...event,name:'Another show'},{...event,sourceUrl:root+'invented'},{...event,sourceUrl:'https://other.example.org/show'}],[url,'https://other.example.org/show']);
 assert.throws(()=>parseResearch(raw),{code:'UNSOURCED_RESULT'});
 const reads=[];
 const result=await replay(raw,async u=>{reads.push(u);return page(u,structured())});
 assert.deepEqual(reads,[url]);
 assert.deepEqual(result.results.map(x=>x.status),['SOURCE_WINDOW_SUPPORTED','DIRECT_EVIDENCE_INSUFFICIENT','SOURCE_NOT_IN_COMPLETED_SEARCH','SOURCE_HOST_NOT_APPROVED']);
 assert.equal(result.sourceRequests,1);
 assert.equal(result.providerRequests,0);
 assert.equal(result.canApprove,false);
 assert.equal(result.scheduleCreated,false);
 assert.equal(result.availabilityConfirmed,false);
});
test('offline replay rejects matched URLs with different date, time, venue, cancellation or unavailable page',async()=>{
 for(const overrides of [{startDate:'2026-12-23T17:00:00+01:00',endDate:'2026-12-23T18:30:00+01:00'},{endDate:date+'T19:00:00+01:00'},{location:{name:'Different hall'}},{eventStatus:'https://schema.org/EventCancelled'}]){
  const result=await replay(response([event]),async u=>page(u,structured(overrides)));
  assert.equal(result.results[0].status,'DIRECT_EVIDENCE_INSUFFICIENT');
 }
 const unavailable=await replay(response([event]),async()=>{throw new Error('fixture unavailable')});
 assert.equal(unavailable.results[0].status,'SOURCE_NOT_RETRIEVED');
});
test('offline replay observes exact place identity and dated hours from actual text, not the model quote',async()=>{
 const place={...event,kind:'place',name:'City museum',place:'Museum building',date:null,start:'09:00',end:'17:00',scheduleType:'daily',visitMinutes:60,scheduleProposal:{date,start:600}};
 const html='<h1>City museum</h1><p>Location: Museum building</p><p>Date: 2026-12-22</p><p>Hours: 09:00–17:00</p>';
 assert.equal((await replay(response([place]),async u=>page(u,html))).results[0].status,'SOURCE_WINDOW_SUPPORTED');
 assert.equal((await replay(response([place]),async u=>page(u,html.replace('Museum building','Different building')))).results[0].status,'DIRECT_EVIDENCE_INSUFFICIENT');
 assert.equal((await replay(response([place]),async u=>page(u,html.replace('2026-12-22','2025-12-22')))).results[0].status,'DIRECT_EVIDENCE_INSUFFICIENT');
});
test('offline replay cannot substitute failed or missing search, malformed structured output or unrelated source',async()=>{
 let reads=0;
 const reader=async u=>{reads++;return page(u,structured())};
 const raw=response([event],[]);
 const result=await replay(raw,reader);
 assert.equal(result.results[0].status,'SOURCE_NOT_IN_COMPLETED_SEARCH');
 raw.output[0].status='in_progress';
 await assert.rejects(replay(raw,reader),{code:'UNSOURCED_RESULT'});
 raw.output[0].status='completed';
 raw.output[1].content[0].text='not JSON';
 await assert.rejects(replay(raw,reader),{code:'INVALID_EXTRACTION'});
 assert.equal(reads,0);
});

test('consulted-source diagnostics distinguish missing, invalid, unsafe, uncovered and unconsulted URLs without reading them',async()=>{
 const uncovered='https://www.agenda.example.org/event?private=redact';
 const candidates=['','not-a-url','http://agenda.example.org/show','https://user:secret@agenda.example.org/show','https://127.0.0.1/show',uncovered,root+'invented',url].map(sourceUrl=>({...event,sourceUrl}));
 const reads=[];
 const result=await replay(response(candidates,[url,uncovered]),async u=>{reads.push(u);return page(u,structured())});
 assert.deepEqual(reads,[url]);
 assert.deepEqual(result.results.map(r=>r.status),['SOURCE_URL_MISSING','SOURCE_URL_INVALID','SOURCE_PROTOCOL_UNSAFE','SOURCE_URL_UNSAFE','SOURCE_HOST_UNSAFE','SOURCE_HOST_NOT_APPROVED','SOURCE_NOT_IN_COMPLETED_SEARCH','SOURCE_WINDOW_SUPPORTED']);
 assert.deepEqual(result.results[5],{index:5,status:'SOURCE_HOST_NOT_APPROVED',hostname:'www.agenda.example.org',inCompletedSearch:true});
 assert.equal(result.results[6].inCompletedSearch,false);
 assert.ok(!JSON.stringify(result).includes('private=redact'));
 assert.ok(!JSON.stringify(result).includes('user:secret'));
});
test('explicitly configured www host can be read; no inferred host alias or URL rewrite',async()=>{
 const alias='https://www.agenda.example.org/show';
 const reads=[];
 const result=await replayConsultedSourceCandidates(response([{...event,sourceUrl:alias}],[alias]),input,{hosts:new Set(['agenda.example.org','www.agenda.example.org']),fetchPage:async u=>{reads.push(u);return page(u,structured())}});
 assert.deepEqual(reads,[alias]);
 assert.equal(result.results[0].status,'SOURCE_WINDOW_SUPPORTED');
});
