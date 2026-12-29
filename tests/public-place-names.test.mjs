import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openFixturePublicIndex} from '../server/public-index.mjs';
import {cityKey,countryKey} from '../server/public-place-names.mjs';
import {withModelLibraryKnowledge} from '../server/model-library-task-context.mjs';
import requestChoices from '../mobile/ui/request-choices.cjs';

const now=Date.parse('2027-01-03T12:00:00Z');
const source=id=>({id,host:id+'.example.org',pathPrefix:'/places',permission:'operator_reviewed_storage_allowed',
 permissionBasis:'synthetic test',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints:id==='public'});
const policy={version:1,policies:['public','restricted'].map(id=>source(id))};
const imagePolicy={version:1,grants:[{id:'photos',host:'photos.example.org',pathPrefix:'/public',licenseLabel:'Synthetic license',
 permissionBasis:'synthetic test',approvedUntil:'2027-01-10T00:00:00Z',metadataStorage:true,remoteDisplay:true,binaryStorage:false,reuse:false}]};
function venue(key,extra={},policyId='public'){
 return {policyId,sourceKey:key,destination:'Madrid',name:'Museum',aliases:['متحف'],city:'Madrid',country:'Spain',
  sourceUrl:'https://'+policyId+'.example.org/places/'+key,checkedAt:'2027-01-03T00:00:00Z',...extra};
}
function library(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-place-names-'));
 const db=openFixturePublicIndex(join(dir,'index.sqlite'),policy,{clock:()=>now,imagePolicy});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 const add=(...venues)=>db.importBatch({version:1,venues,sessions:[]}).venues;
 function photo(itemId){
  const {id}=db.proposeImage({id:'editor',roles:['image_editor']},{itemId,grantId:'photos',url:'https://photos.example.org/public/a.jpg',
   sourceUrl:'https://photos.example.org/public/a',attribution:'Photographer',dossierRef:'dossier-'+randomUUID(),quality:4,expiresAt:'2027-01-10T00:00:00Z'});
  db.decideImage({id:'approver',roles:['image_approver']},id,{decision:'approve',confirmRights:true,confirmIdentity:true});
 }
 return {db,add,photo,keys:destination=>db.modelPlaceKnowledge({destination}).observations.map(row=>row.sourceUrl.split('/').at(-1)).sort()};
}

test('reviewed names join languages and spelling marks but never similar or unlisted cities',()=>{
 for(const names of [['مدريد','Madrid',' MADRID '],['إشبيلية','اشبيليه','Seville','Sevilla'],['جدة','جده','Jeddah'],['إسطنبول','اسطنبول','Istanbul']]){
  assert.equal(new Set(names.map(name=>cityKey(name))).size,1,names[0]);
 }
 for(const names of [['إسبانيا','اسبانيا','Spain','ES'],['السعودية','المملكة العربية السعودية','Saudi Arabia'],['تركيا','Turkey','Türkiye'],['بريطانيا','المملكة المتحدة','UK']]){
  assert.equal(new Set(names.map(name=>countryKey(name))).size,1,names[0]);
 }
 const different=['Madrid','Madridejos','Nice','Venice','Málaga','Malaga','San Sebastián'];
 assert.equal(new Set(different.map(name=>cityKey(name))).size,different.length);
 assert.notEqual(countryKey('Austria'),countryKey('Australia'));
 assert.equal(countryKey(' Synthetic  Land '),'synthetic land');
});
test('every city offered on the request screen has a reviewed second spelling',()=>{
 const letters=[...'ابتثجحخدذرزسشصضطظعغفقكلمنهوي'];
 const offered=new Set(letters.flatMap(letter=>requestChoices.search(letter)));
 assert.ok(offered.size>=15);
 for(const city of offered)assert.match(cityKey(city),/^[a-z -]+$/,city);
});
test('Arabic and Latin destinations read the same eligible observations and stored records keep their source names',t=>{
 const h=library(t);
 h.add(venue('latin'),venue('arabic',{destination:'مدريد',city:'مدريد',country:'إسبانيا'}),venue('secret',{},'restricted'),
  venue('near',{destination:'Madridejos',city:'Madridejos'}),venue('paris',{destination:'Paris',city:'Paris',country:'France'}));
 for(const name of ['مدريد','Madrid'])assert.deepEqual(h.keys(name),['arabic','latin']);
 assert.deepEqual(h.keys('باريس'),['paris']);
 assert.deepEqual(h.keys('Madridejos'),['near']);
 assert.deepEqual(h.keys('روما'),[]);
 const rows=h.db.modelPlaceKnowledge({destination:'مدريد'}).observations;
 assert.deepEqual(rows.map(row=>[row.city,row.country]).sort(),[['Madrid','Spain'],['مدريد','إسبانيا']]);
 assert.deepEqual(rows.map(row=>row.canonicalPlaceId),[null,null]);
 const task=withModelLibraryKnowledge({destination:'مدريد'},h.db);
 assert.equal(task.destination,'مدريد');assert.equal(task.libraryKnowledge.observations.length,2);
});
test('a photo matches across languages only with the same country, name and source page',t=>{
 const h=library(t),[itemId]=h.add(venue('museum'));h.photo(itemId);
 const request={name:'متحف',city:'مدريد',country:'إسبانيا',sourceUrls:[venue('museum').sourceUrl]};
 const found=extra=>h.db.displayVenueMedia([{...request,...extra}])[0]?.itemId??null;
 assert.equal(found({}),itemId);
 assert.equal(found({country:null}),itemId);
 for(const extra of [{country:'فرنسا'},{city:'برشلونة'},{name:'معرض'},{sourceUrls:['https://public.example.org/places/other']}]){
  assert.equal(found(extra),null,JSON.stringify(extra));
 }
 // The same label recorded in the other language is an unreviewed second branch.
 h.add(venue('second',{destination:'مدريد',city:'مدريد',country:'إسبانيا'}));
 assert.equal(found({}),null);
});
