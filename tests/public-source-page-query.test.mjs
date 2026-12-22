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
const policy={version:1,policies:[{id:'madrid',host:domain,pathPrefix:prefix,permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic test only',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints:true,pageQuery:{pathPrefix:prefix,params:[
 {name:'vgnextoid',format:'vignette-id',required:true},
 {name:'vgnextchannel',format:'vignette-id',required:true},
 {name:'idCapitulo',format:'positive-integer',required:false},
 {name:'vgnextfmt',format:'literal',value:'default',required:false},
]}}]};
const venue={policyId:'madrid',sourceKey:'synthetic-museum',destination:'Madrid',name:'Synthetic museum',aliases:[],city:'Madrid',country:'ES',sourceUrl:url,checkedAt:'2027-01-01T00:00:00Z'};
const batch=(v=venue)=>({version:1,venues:[v],sessions:[]});
const normalize=(sourceUrl,p=policy)=>normalizePublicObservation(batch({...venue,sourceUrl}),p,now);
const denied={code:'INDEX_STORAGE_NOT_AUTHORIZED'};
const withoutRule=p=>{const copy={...p};delete copy.pageQuery;return copy};
const plain=withoutRule(policy.policies[0]);
const {pageQuery}=policy.policies[0];

test('known public page identifiers preserve the publisher URL and existing identity anchor',()=>{
 const legacy=normalize(base);
 // Query-free source URLs keep the fingerprint of a policy without a query rule.
 assert.equal(validateIndexPolicy({version:1,policies:[plain]}).get('madrid').pageQuery,undefined);
 // Adding the rule is a policy change, so that policy's stored observations re-import.
 assert.notEqual(validateIndexPolicy({version:1,policies:[plain]}).get('madrid').fingerprint,validateIndexPolicy(policy).get('madrid').fingerprint);
 for(const candidate of [url,base+'?'+oid+'&'+channel,base+'?idCapitulo=12345678&'+search+'&vgnextfmt=default']){
  const observation=normalize(candidate);
  assert.equal(observation.body.sourceUrl,candidate);
  assert.equal(observation.id,legacy.id);
  assert.equal(observation.policyFingerprint,legacy.policyFingerprint);
 }
});

test('query-bearing source still requires live matching storage policy and path',()=>{
 assert.throws(()=>normalize(url,{version:1,policies:[]}),denied);
 // A page-query rule must lie inside the policy scope; keep it unless the prefix moved away.
 const scoped=overrides=>{
  const p={...policy.policies[0],...overrides};
  const inside=p.pathPrefix==='/'||prefix.startsWith(p.pathPrefix+'/')||prefix===p.pathPrefix;
  return {version:1,policies:[{...p,pageQuery:{...p.pageQuery,pathPrefix:inside?prefix:p.pathPrefix}}]};
 };
 assert.throws(()=>normalize(url,scoped({approvedUntil:'2026-12-31T00:00:00Z'})),denied);
 assert.throws(()=>normalize(url,scoped({pathPrefix:prefix+'/Different'})),denied);
 assert.throws(()=>normalize(url,scoped({host:'example.org'})),denied);
 // The query rule belongs to the policy: a policy for another host without a rule denies.
 assert.throws(()=>normalize(url.replace(domain,'example.org'),{version:1,policies:[withoutRule(scoped({host:'example.org'}).policies[0])]}),denied);
 assert.throws(()=>normalize('https://'+domain+'/other?'+search,scoped({pathPrefix:'/'})),denied);
 assert.throws(()=>normalize(url.replace(domain,'madrid.es'),{version:1,policies:[withoutRule(scoped({host:'madrid.es'}).policies[0])]}),denied);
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

test('query parameters are policy data: no rule, another host or a narrower rule fail closed',()=>{
 const withRule=rule=>({version:1,policies:[{...plain,...(rule===undefined?{}:{pageQuery:rule})}]});
 // Without a page-query rule, the same Madrid page is not accepted with a query.
 assert.throws(()=>normalize(url,withRule(undefined)),denied);
 assert.equal(normalize(base,withRule(undefined)).body.sourceUrl,base);
 // The same rule on another publisher works the same way; nothing is host-coded.
 const other={...plain,id:'other',host:'www.example.org',pathPrefix:'/agenda',pageQuery:{pathPrefix:'/agenda',params:[{name:'vgnextoid',format:'vignette-id',required:true}]}};
 const otherUrl='https://www.example.org/agenda/item?'+oid;
 assert.equal(normalizePublicObservation(batch({...venue,policyId:'other',sourceUrl:otherUrl}),{version:1,policies:[other]},now).body.sourceUrl,otherUrl);
 // A rule scoped to a narrower path does not cover sibling pages.
 const narrow=withRule({...pageQuery,pathPrefix:prefix+'/Agenda'});
 assert.throws(()=>normalize(url,narrow),denied);
 // An optional parameter the rule omits is rejected.
 const strict=withRule({...pageQuery,params:pageQuery.params.slice(0,2)});
 assert.throws(()=>normalize(base+'?idCapitulo=12&'+search,strict),denied);
 assert.equal(normalize(url,strict).body.sourceUrl,url);
});

test('malformed page-query rules are rejected as invalid policy',()=>{
 const invalid={code:'INDEX_POLICY_INVALID'};
 const param=pageQuery.params[0];
 for(const rule of [
  null,{},{pathPrefix:prefix},{pathPrefix:prefix,params:[]},
  {pathPrefix:'/elsewhere',params:[param]},
  {pathPrefix:prefix,params:[{...param,format:'regex'}]},
  {pathPrefix:prefix,params:[{...param,pattern:'.*'}]},
  {pathPrefix:prefix,params:[{...param,name:'a b'}]},
  {pathPrefix:prefix,params:[param,param]},
  {pathPrefix:prefix,params:[{...param,required:false}]},
  {pathPrefix:prefix,params:[{name:'fmt',format:'literal',required:true}]},
  {pathPrefix:prefix,params:[{...param,value:'x'}]},
  {pathPrefix:prefix,params:Array.from({length:9},(_,i)=>({...param,name:'p'+i}))},
  {pathPrefix:prefix,params:[param],extra:true},
 ])assert.throws(()=>validateIndexPolicy({version:1,policies:[{...plain,pageQuery:rule}]}),invalid,JSON.stringify(rule));
});

test('query parameter names must be strings, not JSON values coerced by RegExp',()=>{
 const invalid={code:'INDEX_POLICY_INVALID'};
 const rule=name=>({...pageQuery,params:[{name,format:'positive-integer',required:true}]});
 for(const name of [1,true,['vgnextoid'],['1']]){
  assert.throws(()=>validateIndexPolicy({version:1,policies:[{...plain,pageQuery:rule(name)}]}),invalid,JSON.stringify(name));
 }
 const valid={version:1,policies:[{...plain,pageQuery:rule('1')}]};
 assert.equal(normalize(base+'?1=2',valid).body.sourceUrl,base+'?1=2');
});

test('query literal values must be strings, even when their JSON value matches the pattern when coerced',()=>{
 const invalid={code:'INDEX_POLICY_INVALID'};
 const rule=value=>({...pageQuery,params:[{name:'fmt',format:'literal',value,required:true}]});
 for(const value of [1,true,['default'],['1']]){
  assert.throws(()=>validateIndexPolicy({version:1,policies:[{...plain,pageQuery:rule(value)}]}),invalid,JSON.stringify(value));
 }
 for(const value of ['default','1','true']){
  const valid={version:1,policies:[{...plain,pageQuery:rule(value)}]};
  assert.equal(normalize(base+'?fmt='+value,valid).body.sourceUrl,base+'?fmt='+value);
 }
});
