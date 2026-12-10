import test from 'node:test';
import assert from 'node:assert/strict';
import {probeMadridReader} from '../server/research-madrid-reader-probe.mjs';
test('Madrid reader plan never invokes the reader; only exact configured hosts are eligible',async()=>{
 const hosts=new Set(['www.madrid.es','madrid.es','not-listed.example.org']);
 const report=await probeMadridReader(hosts,{reader:async()=>{throw new Error('UNEXPECTED_READ')}});
 assert.equal(report.modelRequests,0);
 assert.deepEqual(report.results.map(r=>[r.hostname,r.status]),[['madrid.es','planned'],['not-listed.example.org','NO_CONFIGURED_PROBE'],['www.madrid.es','planned']]);
 assert.equal(report.redirectsFollowed,false);
});
test('Madrid reader check isolates a failed or redirected source without discarding successful reads',async()=>{
 const hosts=new Set(['www.madrid.es','www.esmadrid.com','www.museothyssen.org']);
 const reads=[];
 const report=await probeMadridReader(hosts,{execute:true,clock:()=>100,reader:async(url,options)=>{
  assert.equal(options.hosts,hosts);
  reads.push(url);
  if(url.includes('esmadrid'))throw Object.assign(new Error('private error text'),{code:'REDIRECT_NOT_FOLLOWED'});
  if(url.includes('thyssen'))throw Object.assign(new Error('private error text'),{code:'UNEXPECTED_SECRET'});
  return {format:'html',bytes:Buffer.from('public fixture')};
 }});
 assert.equal(reads.length,3);
 assert.equal(report.retrieved,1);
 assert.deepEqual(report.results.map(r=>r.code??r.status),['REDIRECT_NOT_FOLLOWED','retrieved','SOURCE_READ_FAILED']);
 assert.ok(!JSON.stringify(report).includes('private error text'));
 assert.equal(report.availabilityConfirmed,false);
});
