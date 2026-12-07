import {projectInspectionCheckpoint} from '../server/generation-inspection-checkpoint.mjs';
import {activityIdentity} from '../server/activity-identity.mjs';
import {attributeSourceFields} from '../server/research-source-fields.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { approvedURL,publicIPv4,inspectPage,inspectSources } from '../server/research-source-inspection.mjs';
const hosts=new Set(['agenda.example.org']);
const url='https://agenda.example.org/event';
const card={id:'activity-1',name:'Flower Workshop',place:'Civic Centre',sources:[{url:url+'?utm_source=test'}]};
const input={startDate:'2027-01-01',endDate:'2027-01-03',planning:{zone:'Europe/Madrid'}};
const event={'@type':'Event',name:card.name,location:{name:card.place},startDate:'2027-01-02T10:00:00+01:00',endDate:'2027-01-02T11:00:00+01:00',eventStatus:'https://schema.org/EventScheduled',offers:{price:'12',priceCurrency:'EUR'}};
const page=e=>({url,html:'<script type="application/ld+json">'+JSON.stringify({'@graph':[e]})+'</script>',retrievedAt:'2026-12-04T00:00:00Z'});
test('only approved exact HTTPS hosts, no credentials, no alternate ports',()=>{assert.equal(approvedURL(url+'?utm_source=x#page=1',hosts),url);for(const x of ['http://agenda.example.org/event','https://other.agenda.example.org/event','https://user@agenda.example.org/event','https://agenda.example.org:8443/event']){assert.equal(approvedURL(x,hosts),null)}});
test('reject nonpublic IPv4 addresses before opening a connection',()=>{for(const x of ['127.0.0.1','10.0.0.2','169.254.169.254','172.16.0.1','192.168.0.1','100.64.0.1','0.0.0.0','224.0.0.1','198.18.0.1','192.0.2.1','203.0.113.1','::1']){assert.equal(publicIPv4(x),false)}assert.equal(publicIPv4('8.8.8.8'),true)});
test('structured exact event identity, local time and price are evidence not bookings',()=>{const r=inspectPage(page(event),card,input,'Europe/Madrid');assert.equal(r.status,'structured_event_matched');const e=r.matchedEvents[0];assert.equal(e.usableFixedWindow,true);assert.equal(e.localStart.time,'10:00');assert.deepEqual(e.reportedPrice,{amount:'12',currency:'EUR'});assert.equal(e.bookingConfirmed,false)});
test('different venue or compound name is never accepted as exact identity',()=>{assert.equal(inspectPage(page({...event,location:{name:'Other'}}),card,input,'Europe/Madrid').status,'no_exact_structured_event_match');assert.equal(inspectPage(page(event),{...card,name:'Flower Workshop / Festival'},input,'Europe/Madrid').status,'no_exact_structured_event_match')});
test('cancelled, date-only, or out-of-window event cannot yield usable fixed window',()=>{for(const e of [{...event,eventStatus:'EventCancelled'},{...event,startDate:'2027-01-02'},{...event,startDate:'2027-02-02T10:00:00+01:00',endDate:'2027-02-02T11:00:00+01:00'}]){assert.equal(inspectPage(page(e),card,input,'Europe/Madrid').matchedEvents[0].usableFixedWindow,false)}});
test('deduplicated source retrieval with cap; no provider requests or itinerary changes',async()=>{let n=0;const saved={input,result:{cards:[card,{...card,id:'activity-2',sources:[{url},{url:url+'/other'},{url:'https://unknown.example.org/x'}]}]}};const before=JSON.stringify(saved);const r=await inspectSources(saved,{hosts,maxPages:1,fetchPage:async u=>{n++;assert.equal(u,url);return page(event)}});assert.equal(n,1);assert.equal(r.providerRequests,0);assert.equal(r.summary.matchedActivities,2);assert.equal(r.canApprove,false);assert.equal(JSON.stringify(saved),before);assert.ok(r.skipped.some(x=>x.reason==='REQUEST_BUDGET_EXHAUSTED'))});
test('summary-contaminated citations are not retrieved and source failure stays explicit',async()=>{const c={...card,sources:[],sourceReview:{observations:[{evidence:'entry\nNotes / how I used sources:',sources:[{url:url+'/mixed'}]},{evidence:'entry',sources:[{url}]}]}};const r=await inspectSources({input,result:{cards:[c]}},{hosts,fetchPage:async u=>{assert.equal(u,url);throw Object.assign(Error('redirect'),{code:'REDIRECT_NOT_FOLLOWED'})}});assert.equal(r.sourceRequests,1);assert.equal(r.pages[0].reason,'REDIRECT_NOT_FOLLOWED');assert.equal(r.summary.matchedActivities,0)});

test('targeted inspection uses only selected attributed URLs in priority order and retains all related cards',async()=>{
 const second=url+'/other',unknown=url+'/not-attributed';
 const saved={input,result:{cards:[card,{...card,id:'activity-2',sources:[{url:second},{url}]}]}};
 const fetched=[];
 const r=await inspectSources(saved,{hosts,maxPages:2,onlyUrls:[unknown,second,url,second],fetchPage:async u=>{fetched.push(u);return {...page(event),url:u}}});
 assert.deepEqual(fetched,[second,url]);assert.equal(r.sourceRequests,2);
 assert.equal(r.pages[1].activities.length,2);
});

test('structured event keeps only explicit named HTTPS organizer declarations without following links',()=>{
 const e={...event,organizer:[{name:'City Arts',url:'https://agenda.example.org/'},{name:'City Arts',url:'https://agenda.example.org/#about'},{name:'Other',url:'http://other.example.org/'},{name:'No link'},{url:'https://other.example.org/'}]};
 const r=inspectPage(page(e),card,input,'Europe/Madrid').matchedEvents[0];
 assert.deepEqual(r.organizers,[{name:'City Arts',url:'https://agenda.example.org/'}]);assert.equal(r.bookingConfirmed,false);
});

test('direct inspection checkpoint preserves extracted evidence and rejects unapproved URLs without raw pages',async()=>{
 const saved={input,result:{cards:[card]}};
 const html=page({...event,location:{name:card.place,address:{streetAddress:'Main Street',addressLocality:'City'},geo:{latitude:42,longitude:2}},organizer:{name:'City Arts',url:'https://agenda.example.org/'}}).html+'<h2>Flower Workshop</h2><p>Civic Centre</p><p>Hours: 10:00–11:00</p>';
 let requests=0;
 const result=await inspectSources(saved,{hosts,fetchPage:async()=>{requests++;return {url,html,retrievedAt:'2026-12-04T00:00:00Z'}}});
 const stored=projectInspectionCheckpoint({...result,html:'RAW-PAGE-MARKER',pages:result.pages.map(p=>({...p,bytes:'RAW-PAGE-MARKER',activities:p.activities.map(a=>({...a,raw:'RAW-PAGE-MARKER'}))}))},hosts);
 assert.deepEqual(stored,result);
 assert.equal(requests,1);
 assert.ok(!JSON.stringify(stored).includes('RAW-PAGE-MARKER'));
 assert.deepEqual(activityIdentity(card,input,stored),activityIdentity(card,input,result));
 assert.deepEqual(attributeSourceFields(saved,stored),attributeSourceFields(saved,result));
 assert.throws(()=>projectInspectionCheckpoint(stored,new Set(['other.example.org'])),{code:'GENERATION_INSPECTION_INVALID'});
 const unavailable=await inspectSources(saved,{hosts,fetchPage:async()=>{throw Object.assign(Error('offline'),{code:'FETCH_FAILED'})}});
 assert.deepEqual(projectInspectionCheckpoint(unavailable,hosts),unavailable);
});
