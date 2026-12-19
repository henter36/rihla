import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openPublicIndex} from '../server/public-index.mjs';
import {referenceWholeTaskDefinition} from '../server/reference-whole-task-definition.mjs';
import {referencePlanTaskDefinition} from '../server/reference-plan-task-definition.mjs';
import {ingestReferencePublicPlaces} from '../server/model-public-venue-ingest.mjs';
import {runProjectedWholeReferenceFixture} from '../server/reference-whole-journey-projection.mjs';

const ex=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const input=ex.input,checkedAt='2026-12-19T12:00:00.000Z',now=Date.parse(checkedAt),dates={startDate:input.startDate,endDate:input.endDate};
const policy={version:1,policies:[{id:'publisher',host:'city.example.org',pathPrefix:'/places',permission:'operator_reviewed_storage_allowed',
 permissionBasis:'synthetic public source policy',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints:true}]};
const editor={id:'editor',roles:['library_editor']},approver={id:'reviewer',roles:['library_approver']};
const omit=(value,keys)=>Object.fromEntries(Object.entries(value).filter(([key])=>!keys.includes(key)));
const proposalFields=['origin','bookingStatus','protectedBookingId'];
function modelClaim(value){
 if(Array.isArray(value))return value.map(item=>modelClaim(item));
 if(value===null||typeof value!=='object')return value;
 if(Object.hasOwn(value,'verification'))return {basis:value.basis,citations:[]};
 return Object.fromEntries(Object.entries(value).filter(([key])=>key!=='fetchedAt').map(([key,item])=>[key,modelClaim(item)]));
}
function rawPlan(){
 const source=structuredClone(ex.draft.journey);
 const journey=omit(source,['version','startDate','endDate','travelers','referencePlan','bookingExecuted']);
 journey.travelSegments=journey.travelSegments.map(segment=>omit(segment,proposalFields));
 journey.lodging=journey.lodging.map(group=>({...omit(group,['selection']),options:group.options.map(option=>omit(option,[...proposalFields,'sourceIds']))}));
 const days=source.referencePlan.days.map(day=>({...day,visits:day.visits.map(visit=>omit(visit,['readiness'])),
  legs:day.legs.map(leg=>omit(leg,['cost','costEvidence','alternatives']))}));
 return modelClaim({schemaVersion:3,result:'plan',days,question:null,journey});
}
function response(value,definition=referenceWholeTaskDefinition()){
 const {task,strategy,version,fingerprint}=definition;
 return {identity:{task,strategy,version,fingerprint},raw:{status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]}};
}
function source(place,key,city='Madrid',extra={}){
 const row={kind:'public_venue',policyId:'publisher',sourceKey:key,sourceUrl:'https://city.example.org/places/'+key,
  name:place.name,aliases:[],city,country:'إسبانيا',address:place.address,checkedAt,...extra};
 place.identity={basis:'source_reported',citations:[{url:row.sourceUrl,quote:'model private quotation must not be stored'}]};
 return row;
}
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-auto-venue-')),file=join(dir,'index.sqlite');
 let db=openPublicIndex(file,policy,{clock:()=>now});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 return {get db(){return db},reopen(p=policy){db.close();db=openPublicIndex(file,p,{clock:()=>now})}};
}
function ingest(h,plan,evidence,def){
 return ingestReferencePublicPlaces({response:response(plan,def),publicPlaceObservations:evidence,libraryIndex:h.db});
}

test('scheduled visits, public preliminary alternatives and every lodging option enter the existing index automatically',t=>{
 const h=setup(t),plan=rawPlan(),day=plan.days[0],visit=day.visits[0];
 const selected=source(visit.place,'selected');
 const option={id:'preliminary-1',title:'A public option',place:{...structuredClone(visit.place),name:'Alternative museum'},intendedDate:day.date,
  proposedStart:null,dateEvidence:{basis:'unknown',citations:[]},reason:'not yet scheduled'};
 day.preliminaryOptions.push(option);
 const alternative=source(option.place,'alternative');
 const hotel=plan.journey.lodging[0].options.map((o,i)=>source(o,'hotel-'+i));
 const protectedVisit=plan.days[1].visits[0],event=plan.days[2].visits[0];
 protectedVisit.kind='protected';event.kind='event';
 const privateRow=source(protectedVisit.place,'private-meeting'),eventRow=source(event.place,'dated-event','Sevilla');
 const baseRow=source(day.startPlace,'private-anchor');
 const evidence=[selected,alternative,...hotel,privateRow,eventRow,baseRow];
 const result=ingest(h,plan,evidence);
 assert.deepEqual(result,{status:'index_ingested',candidates:4,eligible:4,inserted:4,unchanged:0,reviewRequired:0,rejected:0});
 const rows=h.db.lookup('Madrid',dates).venues;
 assert.equal(rows.length,4);
 assert.deepEqual(new Set(rows.map(x=>x.name)),new Set([selected,alternative,...hotel].map(x=>x.name)));
 assert.deepEqual(h.db.lookup('Sevilla',dates).venues,[]);
 for(const row of rows){
  assert.equal(row.recheckRequired,true);
  assert.deepEqual(row.badges,[]);
  for(const key of ['price','availability','address','date','requestId','quote','protectedActivityId','travelers'])assert.equal(Object.hasOwn(row,key),false,key);
 }
 assert.equal(h.db.lookup('Madrid',dates).canApprove,false);
 assert.throws(()=>h.db.importBatch({version:1,venues:[],sessions:[]}),{code:'INDEX_IMPORT_REVIEW_REQUIRED'});
 const anchor=h.db.placeIdentityForObservation(rows.find(x=>x.name===selected.name).id).placeId;
 h.reopen();
 const again=ingest(h,plan,evidence);
 assert.equal(again.inserted,0);assert.equal(again.unchanged,4);
 const same=h.db.lookup('Madrid',dates).venues.find(x=>x.name===selected.name);
 assert.equal(h.db.placeIdentityForObservation(same.id).placeId,anchor);
});

test('model-only citations, ambiguous listing branches and mismatched public facts cannot publish a place',t=>{
 const h=setup(t),plan=rawPlan(),place=plan.days[0].visits[0].place,row=source(place,'listing');
 assert.equal(ingest(h,plan,[]).inserted,0);
 assert.equal(ingest(h,plan,[{...row,name:'Unrelated public name'}]).inserted,0);
 assert.equal(ingest(h,plan,[{...row,city:'Other'}]).inserted,0);
 assert.equal(ingest(h,plan,[{...row,sourceUrl:'https://city.example.org/places/other'}]).inserted,0);
 assert.equal(ingest(h,plan,[row,{...row,sourceKey:'another-branch',address:'12 Other Street'}]).inserted,0);
 place.address='1 Public Street';
 assert.equal(ingest(h,plan,[{...row,address:'2 Other Street'}]).inserted,0);
 assert.equal(ingest(h,plan,[{...row,address:'1 Public Street'}]).inserted,1);
});

test('source rights are enforced and one ineligible observation does not block eligible ones',t=>{
 const h=setup(t),plan=rawPlan();
 const allowed=source(plan.days[0].visits[0].place,'allowed');
 const unknown=source(plan.days[1].visits[0].place,'unknown','Madrid',{policyId:'not-approved'});
 const token=source(plan.days[2].visits[0].place,'token','Sevilla',{sourceUrl:'https://city.example.org/places/token?secret=private'});
 const result=ingest(h,plan,[allowed,unknown,token]);
 assert.equal(result.inserted,1);assert.equal(result.rejected,2);
 h.reopen({version:1,policies:[]});
 assert.equal(h.db.lookup('Madrid',dates).venues.length,0);
 assert.equal(ingest(h,plan,[allowed]).rejected,1);
});

test('existing and excluded source identities are never overwritten or duplicated by automatic intake',t=>{
 const h=setup(t),plan=rawPlan(),place=plan.days[0].visits[0].place,row=source(place,'first');
 assert.equal(ingest(h,plan,[row]).inserted,1);
 const before=h.db.lookup('Madrid',dates).venues[0];
 const id=before.id;
 const exclusion=h.db.proposeExclusion(editor,{itemId:id,reason:'safety_review',until:'2026-12-25T00:00:00Z'});
 h.db.decideExclusion(approver,exclusion.id,{decision:'approve',confirmScope:true});
 assert.equal(ingest(h,plan,[row]).reviewRequired,1);
 const second=source(place,'another-source-key');
 assert.equal(ingest(h,plan,[second]).reviewRequired,1);
 assert.equal(h.db.lookup('Madrid',dates).venues.length,0);
});

test('dated v1 result can enrich only sourced permanent identity; malformed task and incomplete response do not write',t=>{
 const h=setup(t),p=rawPlan(),day=p.days[0],row=source(day.visits[0].place,'v1');
 const plan={schemaVersion:1,result:'plan',days:[day],question:null};
 const valid=response(plan,referencePlanTaskDefinition());
 const bad=structuredClone(valid);bad.identity.fingerprint='other';
 assert.equal(ingestReferencePublicPlaces({response:bad,libraryIndex:h.db,publicPlaceObservations:[row]}).inserted,0);
 bad.identity=valid.identity;bad.raw.status='incomplete';
 assert.equal(ingestReferencePublicPlaces({response:bad,libraryIndex:h.db,publicPlaceObservations:[row]}).inserted,0);
 assert.equal(ingest(h,plan,[row],referencePlanTaskDefinition()).inserted,1);
});

test('projected whole-task synthetic transport saves eligible places once without modifying the plan or retrying transport',async t=>{
 const h=setup(t),plan=rawPlan(),row=source(plan.days[0].visits[0].place,'task-ingest'),raw=response(plan).raw;
 let calls=0;
 const fetcher=async()=>{calls++;return {ok:true,json:async()=>raw}};
 const base=await runProjectedWholeReferenceFixture(input,{fetcher,readOwnedAppointments:()=>[]});
 const actual=await runProjectedWholeReferenceFixture(input,{fetcher,readOwnedAppointments:()=>[],libraryIndex:h.db,publicPlaceObservations:[row]});
 assert.deepEqual(actual,base);
 assert.equal(h.db.lookup('Madrid',dates).venues.length,1);
 const unavailable={ingestTrustedPublicVenueObservations(){throw new Error('unavailable')}};
 const fallback=await runProjectedWholeReferenceFixture(input,{fetcher,readOwnedAppointments:()=>[],libraryIndex:unavailable,publicPlaceObservations:[row]});
 assert.deepEqual(fallback,base);assert.equal(calls,3);
 let reads=0;
 await assert.rejects(runProjectedWholeReferenceFixture(input,{fetcher,readOwnedAppointments:()=>++reads===1?[]:[{id:'changed'}],
  libraryIndex:{ingestTrustedPublicVenueObservations(){assert.fail('unapproved context must not ingest')}},publicPlaceObservations:[row]}),
 {code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
});
