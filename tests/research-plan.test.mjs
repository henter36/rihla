import test from 'node:test';
import assert from 'node:assert/strict';
import {evidenceSegments,normalizeActivities,buildPreview,researchActivities} from '../server/research-plan.mjs';
import {openStore} from '../server/store.mjs';
const input={destination:'Girona',startDate:'2027-01-01',endDate:'2027-01-02',preferences:'family'};
const quote='Festival Local at Centre Civic 2027-01-01 10:00 11:00 free';
const src='https://example.org/agenda';
const item={evidenceId:'e1',quote,name:'Festival Local',place:'Centre Civic',description:'تجربة',kind:'event',date:'2027-01-01',start:'10:00',end:'11:00',priceText:'free',bookingUrl:null};
const report={citationParts:[{text:quote,annotations:[{url:src,start_index:0,end_index:quote.length}]}]};
const segments=evidenceSegments(report);
const cards=()=>normalizeActivities({activities:[item]},segments,input).cards;
const p={basePlace:'Hotel',zone:'Europe/Madrid',mode:'walk',start:540,end:1200};
test('evidence anchored to cited paragraph; reject missing offsets',()=>{assert.equal(segments[0].excerpt,quote);assert.equal(evidenceSegments({citationParts:[{text:quote,annotations:[{url:src}]}]}).length,0)});
test('reject invented name and quote',()=>{assert.equal(normalizeActivities({activities:[{...item,name:'Invented'},{...item,quote:'not present'}]},segments,input).cards.length,0)});
test('strip unsupported times, price and links',()=>{const c=normalizeActivities({activities:[{...item,start:'12:00',priceText:'99 EUR',bookingUrl:'https://unknown.org'}]},segments,input).cards[0];assert.equal(c.start,null);assert.equal(c.priceText,null);assert.equal(c.bookingUrl,null)});
test('deduplicate and reject out-of-period dates',()=>{assert.equal(normalizeActivities({activities:[item,item]},segments,input).cards.length,1);assert.equal(normalizeActivities({activities:[item]},segments,{...input,startDate:'2027-02-01',endDate:'2027-02-02'}).cards.length,0)});
test('preview never approved; route uncertainty blocks even if event time is cited',()=>{const r=buildPreview(cards(),input,p);assert.equal(r.canApprove,false);assert.equal(r.trip.days[0].activities.length,1);assert.ok(r.issues.some(x=>x.code==='ROUTE_UNVERIFIED'));assert.equal(r.trip.days.length,2)});
test('overlapping or unknown-time activities remain unscheduled',()=>{const c=cards()[0];const r=buildPreview([c,{...c,id:'b'},{...c,id:'c',start:null}],input,p);assert.equal(r.trip.days[0].activities.length,1);assert.equal(r.unscheduled.length,2)});
test('source registry persists and deduplicates by destination and URL',()=>{const s=openStore(':memory:');try{s.rememberSources('Girona',[{url:src,title:'Agenda'}],'2026-12-01');s.rememberSources('Girona',[{url:src,title:'Updated'}],'2026-12-02');assert.equal(s.listSources('Girona').length,1);assert.equal(s.listSources('Girona')[0].title,'Updated')}finally{s.close()}});
test('two-stage mocked discovery extracts sourced candidates and records cited URLs',async()=>{const s=openStore(':memory:');let count=0;try{const r=await researchActivities({...input,planning:p},{store:s,env:{OPENAI_API_KEY:'fake',OPENAI_MODEL:'test'},fetcher:async(_,opts)=>{const b=JSON.parse(opts.body);count++;if(count===1){assert.equal(b.tools[0].type,'web_search');return new Response(JSON.stringify({status:'completed',output:[{type:'web_search_call',status:'completed'},{type:'message',content:[{type:'output_text',text:quote,annotations:[{type:'url_citation',url:src,start_index:0,end_index:quote.length}]}]}]}))}assert.equal(b.text.format.strict,true);assert.equal(b.tools,undefined);return new Response(JSON.stringify({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({activities:[item]})}]}]}))}});assert.equal(count,2);assert.equal(r.cards.length,1);assert.equal(r.preview.canApprove,false);assert.equal(s.listSources('Girona').length,1)}finally{s.close()}});

test('opt-in trace accounts for every input including duplicate and unprocessed rows',()=>{
 const activities=[item,item,{...item,evidenceId:'missing'},...Array.from({length:29},()=>item)];
 const result=normalizeActivities({activities},segments,input,{traceCandidates:true});
 assert.equal(result.cards.length,1);
 assert.equal(result.candidateTrace.length,activities.length);
 assert.deepEqual(result.candidateTrace[0],{index:0,disposition:'selected_for_review',candidateId:'activity-1',evidenceId:'e1'});
 assert.deepEqual(result.candidateTrace[1],{index:1,disposition:'not_selected',reason:'DUPLICATE',relatedCandidateId:'activity-1'});
 assert.equal(result.candidateTrace[2].reason,'EVIDENCE_BLOCK_MISSING');
 assert.deepEqual(result.candidateTrace.slice(30),[30,31].map(index=>({index,disposition:'not_processed',reason:'EXTRACTION_CANDIDATE_LIMIT'})));
 assert.equal(normalizeActivities({activities},segments,input).candidateTrace,undefined);
});
test('trace identifies deferred candidates separately from invalid evidence',()=>{
 const many=Array.from({length:17},(_,i)=>{
  const name='Festival '+i,excerpt=name+' at Centre Civic 2027-01-01 10:00 11:00';
  return {activity:{...item,evidenceId:'e'+i,name,quote:excerpt},segment:{id:'e'+i,excerpt,url:src}};
 });
 const result=normalizeActivities({activities:many.map(x=>x.activity)},many.map(x=>x.segment),input,{traceCandidates:true});
 assert.equal(result.candidateTrace.length,17);
 const deferred=result.candidateTrace.filter(x=>x.disposition==='deferred');
 assert.equal(deferred.length,5);
 assert.ok(deferred.every(x=>x.candidateId&&x.evidenceId&&x.reason==='CANDIDATE_NOT_SELECTED_FOR_REVIEW'));
 assert.equal(result.cards.length,12);
});
