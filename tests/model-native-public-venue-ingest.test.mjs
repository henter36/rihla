import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openPublicIndex} from '../server/public-index.mjs';
import * as intake from '../server/model-public-venue-ingest.mjs';
import {travelerAnswerTaskDefinition} from '../server/reference-traveler-answer-definition.mjs';
import {syntheticTravelerAnswer} from '../scripts/research-general-traveler-answer-fixture.mjs';

const checkedAt='2026-12-28T12:00:00.000Z',now=Date.parse(checkedAt);
const policy={version:1,policies:[{id:'publisher',host:'city.example.org',pathPrefix:'/places',permission:'operator_reviewed_storage_allowed',
 permissionBasis:'synthetic licensed public source',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints:true}]};
const {task,strategy,version,fingerprint,format}=travelerAnswerTaskDefinition();
const snapshot={taskIdentity:{task,strategy,version,fingerprint},context:{secret:'PRIVATE CONTEXT'}};
const context={destination:'Madrid',destinationCountry:'Spain',startDate:'2027-05-04',endDate:'2027-05-05',planning:{zone:'Europe/Madrid'},ownedAppointments:[]};
const fixture=()=>JSON.parse(syntheticTravelerAnswer({model:'synthetic-only',input:JSON.stringify(context),text:{format}}).output[0].content[0].text);
const wrap=answer=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(answer)}]}]});
function source(name,key,type='Museum',city='Madrid',alternateName){
 const url='https://city.example.org/places/'+key;
 const evidence={claim:'PRIVATE CLAIM',basis:'published',url,excerpt:'PRIVATE EXCERPT',observedAt:checkedAt};
 const page={url,format:'html',retrievedAt:checkedAt,html:'<script type="application/ld+json">'+JSON.stringify({
  '@context':'https://schema.org','@type':type,'@id':url+'#venue',url,name,alternateName,address:{'@type':'PostalAddress',addressLocality:city,addressCountry:'Spain',streetAddress:'1 Public Street'}})+'</script>'};
 return {evidence,page:{policyId:'publisher',page},place:{name,city,country:'Spain',address:'1 Public Street',evidence:[evidence]}};
}
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-native-intake-')),file=join(dir,'index.sqlite');
 let db=openPublicIndex(file,policy,{clock:()=>now});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 return {get db(){return db},reopen(){db.close();db=openPublicIndex(file,policy,{clock:()=>now})}};
}
const run=(h,raw,pages,extra={})=>intake.ingestTravelerAnswerPublicPlaces({snapshot,raw,libraryIndex:h.db,publicSourcePages:{policy,now,pages},...extra});

test('native answer enriches the existing index from eligible scheduled and optional places, meals and all hotel options only',t=>{
 const h=setup(t),answer=fixture(),day=answer.days[0],entry=day.schedule[0];
 const museum=source('Public Museum','museum'),alternative=source('Public Gallery','gallery','ArtGallery'),meal=source('Public Restaurant','restaurant','Restaurant');
 Object.assign(entry,{place:museum.place,title:'PRIVATE TITLE',note:'PRIVATE NOTE'});
 day.optionalIdeas.push({...structuredClone(entry),place:{...alternative.place,evidence:[]},evidence:[alternative.evidence],start:null,end:null});
 day.schedule.push({...structuredClone(entry),kind:'meal',place:meal.place});
 const hotels=answer.lodging[0].options.map((hotel,i)=>{
  const row=source('Public Hotel '+i,'hotel-'+i,'Hotel');
  Object.assign(hotel,{name:row.place.name,address:row.place.address,evidence:[row.evidence],room:'PRIVATE ROOM',pricePerNight:{amount:98765,currency:'EUR',unit:'room',basis:'estimate',observedAt:null,evidence:[]}});
  return row;
 });
 const anchor=source('Private anchor','anchor');day.startPlace=anchor.place;
 const unrelated=source('Unrelated place','unrelated');
 const raw=wrap(answer),before=structuredClone(raw),pages=[museum,alternative,meal,...hotels,anchor,unrelated].map(row=>row.page);
 const fetch=t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden')});
 assert.deepEqual(run(h,raw,pages),{status:'index_ingested',candidates:5,eligible:5,inserted:5,unchanged:0,reviewRequired:0,rejected:0});
 assert.deepEqual(raw,before);assert.equal(fetch.mock.calls.length,0);
 const found=h.db.modelPlaceKnowledge({destination:'Madrid'}).observations;
 assert.deepEqual(new Set(found.map(row=>row.name)),new Set(['Public Museum','Public Gallery','Public Restaurant','Public Hotel 0','Public Hotel 1']));
 assert.doesNotMatch(JSON.stringify(found),/PRIVATE|98765|2027-05-04|2027-05-05/);
 assert.ok(found.every(row=>row.recheckRequired));
 const ids=new Map(found.map(row=>[row.name,row.placeId]));h.reopen();
 const replay=run(h,raw,pages);assert.equal(replay.inserted,0);assert.equal(replay.unchanged,5);
 assert.deepEqual(new Map(h.db.modelPlaceKnowledge({destination:'Madrid'}).observations.map(row=>[row.name,row.placeId])),ids);
});

test('native ingestion does not require dates, a complete itinerary or traveler input, but requires matching independent public observations',t=>{
 const h=setup(t),answer=fixture(),hotel=answer.lodging[0].options[0],row=source('Public Hotel','hotel','Hotel');
 Object.assign(hotel,{name:row.place.name,address:row.place.address,evidence:[row.evidence]});
 answer.days=[];answer.period=null;answer.lodging[0].checkIn=null;answer.lodging[0].checkOut=null;
 answer.question='PRIVATE QUESTION';
 const raw=wrap(answer);
 assert.equal(run(h,raw,[]).inserted,0);
 assert.equal(run(h,raw,[source('Other hotel','hotel','Hotel').page]).inserted,0);
 assert.equal(run(h,raw,[source('Public Hotel','hotel','Hotel','Other city').page]).inserted,0);
 assert.equal(run(h,raw,[row.page],{snapshot:{taskIdentity:{...snapshot.taskIdentity,fingerprint:'wrong'}}}).inserted,0);
 assert.equal(run(h,{...raw,status:'incomplete'},[row.page]).inserted,0);
 assert.equal(run(h,raw,[{...row.page,policyId:'unapproved'}]).inserted,0);
 assert.equal(run(h,raw,[row.page],{libraryIndex:{ingestTrustedPublicVenueObservations(){throw new Error('unavailable')}}}).status,'partial_or_unavailable');
 assert.equal(run(h,raw,[row.page]).inserted,1);
});

test('owned appointment venues never enter the shared index through native activities, ideas, meals, hotels or source aliases',t=>{
 const h=setup(t),answer=fixture(),day=answer.days[0],entry=day.schedule[0];
 const privateVenue=source('Private Place','private'),alias=source('Different venue label','alias','Museum','Madrid','Private Place');
 const hotel=source('Private Place','private-hotel','Hotel'),publicVenue=source('Public Gallery','gallery','ArtGallery');
 Object.assign(entry,{title:'A different title',place:privateVenue.place});
 day.optionalIdeas.push({...structuredClone(entry),title:'Another title',start:null,end:null});
 day.schedule.push({...structuredClone(entry),kind:'meal',title:'Lunch title'},
  {...structuredClone(entry),place:alias.place}, {...structuredClone(entry),place:publicVenue.place});
 Object.assign(answer.lodging[0].options[0],{name:hotel.place.name,address:hotel.place.address,evidence:[hotel.evidence]});
 const privateSnapshot={...snapshot,context:{...context,ownedAppointments:[{title:'Private meeting',place:'  Ｐｒｉｖａｔｅ   Place  '}]}};
 const raw=wrap(answer),before=structuredClone(raw),pages=[privateVenue,alias,hotel,publicVenue].map(row=>row.page);
 const counts=run(h,raw,pages,{snapshot:privateSnapshot});
 assert.equal(counts.inserted,1);
 assert.deepEqual(h.db.modelPlaceKnowledge({destination:'Madrid'}).observations.map(row=>row.name),['Public Gallery']);
 assert.deepEqual(raw,before);
 h.reopen();
 assert.equal(run(h,raw,pages,{snapshot:privateSnapshot}).inserted,0);
 assert.deepEqual(h.db.modelPlaceKnowledge({destination:'Madrid'}).observations.map(row=>row.name),['Public Gallery']);
});
