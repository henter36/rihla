import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readPublicVenueObservation} from '../server/public-source-observation-reader.mjs';
import {openPublicIndex} from '../server/public-index.mjs';
import {runProjectedWholeReferenceFixture} from '../server/reference-whole-journey-projection.mjs';
import {ex,rawPlan,response} from './helpers/reference-whole-model-fixture.mjs';

const checkedAt='2026-12-19T12:00:00.000Z',now=Date.parse(checkedAt),sourceUrl='https://city.example.org/places/museum';
const policyId='publisher',policy={version:1,policies:[{id:policyId,host:'city.example.org',pathPrefix:'/places',permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic only',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints:true}]};
const options={policy,policyId,now};
const root={ '@context':'https://schema.org','@type':'Museum','@id':sourceUrl+'#museum',url:sourceUrl,name:'Museum',alternateName:['المتحف'],address:{'@type':'PostalAddress',addressLocality:'Madrid',addressCountry:'إسبانيا',streetAddress:'1 Public Street'},description:'do not store',offers:{price:99},telephone:'private not stored'};
const script=value=>'<script type="application/ld+json">'+JSON.stringify(value)+'</script>';
const page=(value=root,extra={})=>({url:sourceUrl,format:'html',retrievedAt:checkedAt,html:script(value),...extra});
const read=(value=root,extra={},opts=options)=>readPublicVenueObservation(page(value,extra),opts);
const graph={'@context':'https://schema.org','@graph':[
 {'@type':'WebPage','@id':sourceUrl+'#page',url:sourceUrl,mainEntity:{'@id':root['@id']}},
 {...root,'@context':undefined},
 {'@type':'Organization','@id':sourceUrl+'#organization',name:'Publisher'}
]};

test('source page identity is projected without copying descriptions prices or unneeded fields',()=>{
 const row=read();
 assert.deepEqual(new Set(Object.keys(row)),new Set(['address','aliases','checkedAt','city','country','kind','name','policyId','sourceKey','sourceUrl']));
 assert.equal(row.name,'Museum');assert.equal(row.country,'إسبانيا');assert.deepEqual(row.aliases,['المتحف']);
 assert.match(row.sourceKey,/^jsonld-[a-f0-9]{64}$/);assert.equal(row.address,'1 Public Street');
 assert.deepEqual(read(graph),row);
 assert.equal(read({...root,name:'New name'}).sourceKey,row.sourceKey);
});

test('no storage permission, expired rights, unsupported page or invalid observation time means no observation',()=>{
 for(const opts of [{...options,policy:{version:1,policies:[]}},{...options,policyId:'different'},{...options,now:Date.parse('2028-01-01')},{...options,policy:{version:1,policies:[{...policy.policies[0],pathPrefix:'/other'}]}}])assert.equal(read(root,{},opts),null);
 for(const extra of [{format:'pdf'},{retrievedAt:'2026-12-20T00:00:00Z'},{retrievedAt:'not-a-date'},{url:sourceUrl+'?token=secret'},{html:'x'.repeat(1024*1024+1)}])assert.equal(read(root,extra),null);
});

test('only a public page-bound primary venue is eligible; private, unrelated or ambiguous graph claims are not',()=>{
 for(const row of [
  {...root,'@type':'Person'},{...root,'@type':'Place'},{...root,'@type':['Museum','Residence']},
  {...root,publicAccess:false},{...root,'@id':'https://other.example.org/place'},
  {...root,'@id':sourceUrl+'?token=abc'},{...root,'@id':undefined},
  {...root,url:'https://other.example.org/'},{...root,address:{...root.address,addressLocality:undefined}},
  {...root,'@context':'https://example.org/context'}, {...root,'@type':'Event',location:root},
  {...graph,'@graph':graph['@graph'].slice(1)}
 ])assert.equal(read(row),null);
 assert.ok(read({...root,'@type':'Place',publicAccess:true}));
 assert.equal(read(root,{html:script(root)+script({...root,name:'conflicting museum'})}),null);
 assert.equal(read(root,{html:script(root)+script({...root,'@id':sourceUrl+'#other'})}),null);
 assert.equal(read(root,{html:script(root)+script({...root,address:null})}),null);
});

test('quoted or hidden script lookalikes and malformed JSON do not become source observations',()=>{
 for(const html of [
  '<!--'+script(root)+'-->',
  '<pre>'+script(root)+'</pre>',
  "<div title='"+script(root).replaceAll("'","&#39;")+"'></div>",
  '<script data-type="application/ld+json">'+JSON.stringify(root)+'</script>',
  '<script title=" type=application/ld+json ">'+JSON.stringify(root)+'</script>',
  '<script type="application/ld+json" type="text/javascript">'+JSON.stringify(root)+'</script>',
  '<script type="application/ld+json">{broken}</script>'
 ])assert.equal(read(root,{html}),null);
});

test('nested example containers do not create observations or displace a real one',()=>{
 const hidden=script({...root,name:'Hidden example'}),visible=script(root);
 for(const tag of ['template','pre','code']){
  const contents='<'+tag+'><'+tag+'></'+tag+'>'+hidden+'</'+tag+'>';
  assert.equal(read(root,{html:contents}),null);
  assert.deepEqual(read(root,{html:contents+visible}),read());
 }
 const mixed='<template><pre><code>'+hidden+'</code></pre><script>const text = "</template>";</script>'+hidden+'</template>';
 assert.equal(read(root,{html:mixed}),null);
 assert.deepEqual(read(root,{html:mixed+visible}),read());
 assert.equal(read(root,{html:'<plaintext>literal</plaintext>'+hidden}),null);
 assert.deepEqual(read(root,{html:visible+'<plaintext>literal</plaintext>'+hidden}),read());
});

test('already-read page evidence feeds the existing whole-trip intake without an extra model request or plan change',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-source-observation-')),file=join(dir,'index.sqlite');
 let db=openPublicIndex(file,policy,{clock:()=>now});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 const plan=rawPlan(),place=plan.days[0].visits[0].place;
 place.address='1 Public Street';
 place.identity={basis:'source_reported',citations:[{url:sourceUrl,quote:'model text not persisted'}]};
 const sourcePage=page({...root,name:place.name,alternateName:[]});
 const observation=readPublicVenueObservation(sourcePage,options);
 assert.ok(observation);
 const publicSourcePages={policy,now,pages:[{get page(){throw new Error('unavailable')}}, {policyId,page:sourcePage},{policyId:'no-permission',page:sourcePage}]};
 const raw=response(plan).raw;
 let networkCalls=0;
 const fetcher=async()=>{networkCalls++;return {ok:true,json:async()=>raw}};
 const base=await runProjectedWholeReferenceFixture(ex.input,{fetcher,readOwnedAppointments:()=>[]});
 const enriched=await runProjectedWholeReferenceFixture(ex.input,{fetcher,readOwnedAppointments:()=>[],libraryIndex:db,publicSourcePages});
 assert.deepEqual(enriched,base);assert.equal(networkCalls,2);
 const dates={startDate:ex.input.startDate,endDate:ex.input.endDate};
 const first=db.lookup('Madrid',dates).venues[0];assert.equal(first.name,place.name);assert.equal(first.sourceUrl,sourceUrl);
 const anchor=db.placeIdentityForObservation(first.id).placeId;
 db.close();db=openPublicIndex(file,policy,{clock:()=>now});
 await runProjectedWholeReferenceFixture(ex.input,{fetcher,readOwnedAppointments:()=>[],libraryIndex:db,publicSourcePages});
 const rows=db.lookup('Madrid',dates).venues;assert.equal(rows.length,1);assert.equal(db.placeIdentityForObservation(rows[0].id).placeId,anchor);
 const failed=read(root,{html:'unstructured source'});assert.equal(failed,null);
 const fallback=await runProjectedWholeReferenceFixture(ex.input,{fetcher,readOwnedAppointments:()=>[],libraryIndex:db,publicSourcePages:{...publicSourcePages,pages:[{policyId,page:page(root,{html:'unstructured source'})}]}});
 assert.deepEqual(fallback,base);assert.equal(networkCalls,4);
 const broken=await runProjectedWholeReferenceFixture(ex.input,{fetcher,readOwnedAppointments:()=>[],libraryIndex:db,publicSourcePages:{get pages(){throw new Error('source unavailable')}}});
 assert.deepEqual(broken,base);assert.equal(networkCalls,5);
 let reads=0;
 const blocked={get pages(){assert.fail('unapproved context must not read pages')}};
 await assert.rejects(runProjectedWholeReferenceFixture(ex.input,{fetcher,readOwnedAppointments:()=>++reads===1?[]:[{id:'changed'}],libraryIndex:db,publicSourcePages:blocked}),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
 assert.equal(db.lookup('Madrid',dates).venues.length,1);
});

const localized=(language,text)=>({'@language':language,'@value':text});
test('published translations stay on one entity regardless of language order',()=>{
 const names=[localized('es','Museo del Río'),localized('ar','متحف النهر')];
 const entity={...root,name:names,alternateName:[localized('en','River Museum'),'Museo']};
 const row=read(entity);
 assert.equal(row.name,'متحف النهر');
 assert.deepEqual(new Set(row.aliases),new Set(['Museo del Río','River Museum','Museo']));
 assert.deepEqual(read({...entity,name:[...names].reverse(),alternateName:[...entity.alternateName].reverse()}),row);
 assert.equal(row.sourceKey,read().sourceKey);
 assert.equal(read({...entity,publicAccess:false}),null);
 assert.equal(read(entity,{},{...options,policyId:'unapproved'}),null);
 assert.equal(read({...entity,name:['Original',...names]}).name,'Original');
});

test('ambiguous or malformed primary values cannot become translated venue names',()=>{
 const first=localized('es','Museo');
 for(const other of [localized('ES','Otro'),localized('bad_tag','Other'),localized('en',''),
  {...localized('ar','متحف'),'@id':'#elsewhere'},{'@value':'Not tagged'},['Nested']]){
  assert.equal(read({...root,name:[first,other]}),null);
 }
 assert.equal(read({...root,name:['Branch A','Branch B']}),null);
 const valid=read({...root,name:first,alternateName:[{'@id':'private'},localized('en','Museum')]});
 assert.deepEqual(valid.aliases,['Museum']);
});

test('one published Arabic name matches a trip and retrieves the same public identity in Spanish',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-translated-'));
 const db=openPublicIndex(join(dir,'index.sqlite'),policy,{clock:()=>now});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 const plan=rawPlan(),place=plan.days[0].visits[0].place;
 place.name='متحف النهر';
 place.identity={basis:'source_reported',citations:[{url:sourceUrl,quote:'Private note'}]};
 const names=[localized('es','Museo del Río'),localized('ar',place.name)];
 const entity={...root,name:names,alternateName:[]};
 let calls=0;
 const fetcher=async()=>{calls++;return {ok:true,json:async()=>response(plan).raw}};
 const publicSourcePages={policy,now,pages:[{policyId,page:page(entity)}]};
 const result=await runProjectedWholeReferenceFixture(ex.input,{fetcher,readOwnedAppointments:()=>[],libraryIndex:db,publicSourcePages});
 assert.equal(result.status,'conditional_draft');
 assert.equal(calls,1);
 const lookup=query=>db.modelPlaceKnowledge({destination:'Madrid',query}).observations;
 const spanish=lookup('Museo del Río');
 assert.equal(spanish.length,1);
 assert.deepEqual(lookup(place.name),spanish);
 assert.equal(spanish[0].recheckRequired,true);
 assert.deepEqual(lookup('River Museum'),[]);
 assert.equal(JSON.stringify(spanish).includes('Private note'),false);
});
