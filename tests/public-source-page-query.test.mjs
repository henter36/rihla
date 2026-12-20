import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {normalizePublicObservation,openPublicIndex,validateIndexPolicy} from '../server/public-index.mjs';

const now=Date.parse('2027-01-01T00:00:00Z');
const prefix='/portales/munimadrid/es/Inicio';
const domain='www.madrid.es';
const pathname=prefix+'/Cultura-ocio-y-deporte/Synthetic-Museum/';
const base='https://'+domain+pathname;
// Synthetic identifiers with the same public navigation syntax as MAD22.
const channel='vgnextchannel=0123456789abcdefVgnVCM0123456789abcdRCRD';
const oid='vgnextoid=fedcba9876543210VgnVCMabcdef01234567RCRD';
const search=channel+'&'+oid;
const url=base+'?'+search;
const policy={version:1,policies:[{id:'madrid',host:domain,pathPrefix:prefix,permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic test only',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints:true}]};
const venue={policyId:'madrid',sourceKey:'synthetic-museum',destination:'Madrid',name:'Synthetic museum',aliases:[],city:'Madrid',country:'ES',sourceUrl:url,checkedAt:'2027-01-01T00:00:00Z'};
const batch=(v=venue)=>({version:1,venues:[v],sessions:[]});
const normalize=(sourceUrl,p=policy)=>normalizePublicObservation(batch({...venue,sourceUrl}),p,now);
const denied={code:'INDEX_STORAGE_NOT_AUTHORIZED'};

test('known public page identifiers preserve the publisher URL and existing identity anchor',()=>{
 const legacy=normalize(base);
 for(const candidate of [url,base+'?'+oid+'&'+channel,base+'?idCapitulo=12345678&'+search+'&vgnextfmt=default']){
  const observation=normalize(candidate);
  assert.equal(observation.body.sourceUrl,candidate);
  assert.equal(observation.id,legacy.id);
  assert.equal(observation.policyFingerprint,legacy.policyFingerprint);
 }
});

test('query-bearing source still requires live matching storage policy and path',()=>{
 assert.throws(()=>normalize(url,{version:1,policies:[]}),denied);
 const scoped=overrides=>({version:1,policies:[{...policy.policies[0],...overrides}]});
 assert.throws(()=>normalize(url,scoped({approvedUntil:'2026-12-31T00:00:00Z'})),denied);
 assert.throws(()=>normalize(url,scoped({pathPrefix:prefix+'/Different'})),denied);
 assert.throws(()=>normalize(url,scoped({host:'example.org'})),denied);
 assert.throws(()=>normalize(url.replace(domain,'example.org'),scoped({host:'example.org'})),denied);
 assert.throws(()=>normalize('https://'+domain+'/other?'+search,scoped({pathPrefix:'/'})),denied);
 assert.throws(()=>normalize(url.replace(domain,'madrid.es'),scoped({host:'madrid.es'})),denied);
 assert.equal(validateIndexPolicy(policy).get('madrid').allowSearchHints,true);
});

test('unknown, tracking, credential-like, duplicated and encoded query values fail closed',()=>{
 const bad=[
  'token=private&'+search,search+'&utm_source=x',search+'&redirect=https://example.org',
  search+'&'+oid,search+'&idCapitulo=private',search+'&vgnextfmt=json',
  search+'&idCapitulo=123&idCapitulo=456',channel,oid,
  search+'&',search.replace('vgnextoid','vgnext%6fid'),
  search.replace('0123456789abcdef','%30123456789abcdef'),
  search.replace('RCRD','RCRD+'),search.replace('RCRD','RCRD=extra'),
 ];
 for(const q of bad)assert.throws(()=>normalize(base+'?'+q),denied,q);
 for(const candidate of [url+'#fragment',url.replace('https:','http:'),url.replace(domain,'user@'+domain),url.replace(domain,domain+':444')]){
  assert.throws(()=>normalize(candidate),denied,candidate);
 }
});

test('published query-free and query-bearing observations survive restart under unchanged policy',t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-public-source-query-')),path=join(dir,'index.sqlite');
 const editor={id:'editor',roles:['library_editor']},reviewer={id:'reviewer',roles:['library_approver']};
 const dates={startDate:'2027-01-02',endDate:'2027-01-03'};
 const open=p=>openPublicIndex(path,p,{clock:()=>now});
 let db=open(policy);
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 const publish=v=>{
  const draft=db.stageDraft(editor,batch(v));
  return db.decideDraft(reviewer,draft.id,{decision:'approve',reason:'source_verified'}).itemId;
 };
 const oldId=publish({...venue,sourceKey:'older',name:'Synthetic landmark',sourceUrl:base});
 const queryId=publish(venue);
 db.close();db=open(policy);
 const rows=db.lookup('Madrid',dates).venues;
 assert.equal(rows.find(v=>v.id===oldId).sourceUrl,base);
 assert.equal(rows.find(v=>v.id===queryId).sourceUrl,url);
 db.close();db=open({version:1,policies:[]});
 assert.equal(db.lookup('Madrid',dates).venues.length,0);
});
