// Local synthetic benchmark. No provider calls, real records or production DB.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {performance} from 'node:perf_hooks';
import {randomUUID} from 'node:crypto';
import {openFixturePublicIndex,openPublicIndex} from '../server/public-index.mjs';
import {openRecommendationLedger} from '../server/recommendation-ledger.mjs';
import {prioritizeRecommendations} from '../server/library-priorities.mjs';
const now=Date.parse('2027-01-03T12:00:00Z'),DAY=86400000;
const policy={version:1,policies:[{id:'fixture',host:'example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic load test only',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:7,allowSearchHints:true}]};
const principal={id:'benchmark-editor',roles:['library_editor']};
const approver={id:'benchmark-approver',roles:['library_approver']};
const batch=(venues=[],sessions=[])=>({version:1,venues,sessions});
const venue=i=>({policyId:'fixture',sourceKey:'v-'+i,destination:'City '+(i%20),name:'Venue '+i,aliases:['مكان '+i],city:'City '+(i%20),country:'ES',sourceUrl:'https://example.org/culture/v-'+i,checkedAt:'2027-01-03T00:00:00Z'});
const session=(i,parent)=>({policyId:'fixture',sourceKey:'s-'+i,destination:'City '+(i%20),name:'Session '+i,venueId:parent,date:'2027-01-04',zone:'Europe/Madrid',start:'10:00',end:'11:00',sourceUrl:'https://example.org/culture/s-'+i,checkedAt:'2027-01-03T00:00:00Z'});
const root=mkdtempSync(join(tmpdir(),'rihla-library-load-')),path=join(root,'index.sqlite'),ledgerPath=join(root,'ledger.sqlite');
let db,ledger,peer,n=now;
const measurements=[];
function measure(name,fn,{repeat=5,ceilingMs=15000}={}){
 const times=[];
 for(let i=0;i<repeat;i++){const start=performance.now();fn();times.push(performance.now()-start)}
 times.sort((a,b)=>a-b);
 const row={name,samples:repeat,medianMs:Math.round(times[Math.floor(times.length/2)]*100)/100,maxMs:Math.round(times.at(-1)*100)/100,ceilingMs};
 measurements.push(row);console.log('RIHLA_LIBRARY_BENCH '+JSON.stringify(row));
 assert.ok(times.at(-1)<=ceilingMs,name+' exceeded synthetic regression ceiling');
}
try{
 db=openFixturePublicIndex(path,policy,{clock:()=>n});
 const ids=[];
 measure('seed_5000_venues_5000_sessions',()=>{
  for(let i=0;i<5000;i+=200)ids.push(...db.importBatch(batch(Array.from({length:200},(_,j)=>venue(i+j)))).venues);
  for(let i=0;i<5000;i+=500)db.importBatch(batch([],Array.from({length:500},(_,j)=>session(i+j,ids[i+j]))));
 },{repeat:1,ceilingMs:60000});
 assert.equal(ids.length,5000);
 measure('catalog_10000',()=>{const r=db.listCatalog(principal,{limit:25});assert.equal(r.total,10000);assert.equal(r.items.length,25);assert.equal(r.nextOffset,25)});
 measure('filtered_city_catalog',()=>{const r=db.listCatalog(principal,{destination:'City 3',kind:'venue',limit:25});assert.equal(r.total,250);assert.equal(r.items.length,25)});
 measure('exact_identity_lookup',()=>{const r=db.listCatalog(principal,{query:ids[100]});assert.equal(r.total,1);assert.equal(r.items[0].id,ids[100])});
 measure('multilingual_search',()=>{const r=db.listCatalog(principal,{query:'مكان 123',kind:'venue'});assert.ok(r.items.some(x=>x.id===ids[123]))});
 measure('traveler_hints',()=>{const r=db.lookup('City 3',{startDate:'2027-01-04',endDate:'2027-01-04'});assert.equal(r.venues.length,50);assert.ok(r.hints.length<=12&&r.externalDiscoveryRequired)});
 measure('quality_report',()=>{const r=db.qualityReport(principal);assert.equal(r.totals.observations,10000);assert.ok(r.findings.length<=200&&r.truncated)});
 ledger=openRecommendationLedger(ledgerPath,{version:1,engineVersions:['fixture'],grants:[{id:'fixture',mode:'identity',indexPolicyId:'fixture',permissionBasis:'synthetic only',approvedUntil:'2027-12-31T00:00:00Z',retentionDays:7,allowDraftHandoff:true}]},policy,{clock:()=>n});
 measure('seed_500_recommendation_identities',()=>{for(let i=0;i<500;i++)ledger.recordDelivered({eventId:randomUUID(),grantId:'fixture',surface:'discovery',engineVersion:'fixture',observation:batch([venue(i)])})},{repeat:1,ceilingMs:60000});
 measure('priority_report',()=>{const q=ledger.reviewQueue(principal),r=prioritizeRecommendations(q,db.recommendationContext(principal,q.items));assert.equal(r.examined,500);assert.equal(r.total,500);assert.equal(r.items.length,200)});
 // Two independently opened handles exercise cross-connection visibility
 // and atomic capacity enforcement, not simultaneous load.
 peer=openPublicIndex(path,policy,{clock:()=>n});
 measure('capacity_and_atomic_rollback',()=>{
  const d=peer.stageDraft(principal,batch([venue(6000)]));
  assert.throws(()=>db.decideDraft(approver,d.id,{decision:'approve',reason:'source_verified'}),{code:'INDEX_CAPACITY'});
  assert.equal(peer.listDrafts(approver).length,1);
  db.decideDraft(approver,d.id,{decision:'reject',reason:'other'});
 },{repeat:3});
 const pending=peer.stageDraft(principal,batch([venue(6001)]));
 assert.equal(db.stageDraft({id:'other',roles:['library_editor']},batch([venue(6001)])).status,'already_pending');
 db.decideDraft(approver,pending.id,{decision:'reject',reason:'other'});
 const before=statSync(path).size;
 n+=7*DAY;
 measure('expiry_cleanup_5000_sessions',()=>{const r=db.listCatalog(principal,{kind:'session'});assert.equal(r.total,0)},{repeat:1,ceilingMs:60000});
 assert.equal(peer.listCatalog(principal).total,5000);
 n+=23*DAY;
 measure('expiry_cleanup_5000_venues',()=>assert.equal(db.listCatalog(principal).total,0),{repeat:1,ceilingMs:60000});
 const memory=process.memoryUsage();
 console.log('RIHLA_LIBRARY_SUMMARY '+JSON.stringify({synthetic:true,peakInventory:10000,ledgerIdentities:500,dbBytesAtCapacity:before,dbBytesAfterExpiry:statSync(path).size,rssBytes:memory.rss,heapUsedBytes:memory.heapUsed,measurements,parallelLoadTested:false,productionSla:false}));
}finally{peer?.close();ledger?.close();db?.close();rmSync(root,{recursive:true,force:true})}
