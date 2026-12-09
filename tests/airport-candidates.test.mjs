import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAirportCandidateCatalog,configuredAirportCandidates} from '../server/airport-candidates.mjs';
const header='ident,type,name,iata_code,iso_country,municipality,latitude_deg,longitude_deg,scheduled_service';
const rows=[
 'SYN1,large_airport,"Airport, ""One""",AAA,SA,Riyadh,24,46,yes',
 'SYN2,closed_airport,Old airport,AAA,SA,Riyadh,25,47,no',
 'SYN3,small_airport,"Other\nairport",BBB,GB,London,,0,no',
 'SYN4,heliport,Uncoded,,GB,London,1,2,no'
];
const csv=[header,...rows].join('\r\n')+'\r\n';
test('open dataset preserves ambiguous and closed airport candidates without approving any route',()=>{
 const catalog=createAirportCandidateCatalog(csv),matches=catalog.lookup('AAA');
 assert.equal(matches.length,2);
 assert.equal(matches[0].name,'Airport, "One"');
 assert.deepEqual(matches[0].referencePoint,{latitude:24,longitude:46});
 assert.equal(matches[1].type,'closed_airport');
 assert.equal(matches[1].scheduledService,false);
 assert.ok(matches.every(x=>x.reviewRequired&&!Object.hasOwn(x,'placeId')&&!Object.hasOwn(x,'zone')));
 assert.equal(catalog.lookup('BBB')[0].name,'Other\nairport');
 assert.equal(catalog.lookup('BBB')[0].referencePoint,null);
 assert.deepEqual(catalog.lookup('aaa'),[]);
 matches.pop();
 assert.equal(catalog.lookup('AAA').length,2);
 assert.match(catalog.sourceDigest,/^[a-f0-9]{64}$/);
});
test('reject invalid CSV structure instead of using an incomplete catalog',()=>{
 for(const invalid of ['', 'iata_code,name\nAAA,Airport',header+'\nSYN1,large_airport,"broken',header+'\nSYN1,large_airport',header+'\nSYN1,large_airport,"bad"suffix,AAA,SA,Riyadh,24,46,yes']){
  assert.throws(()=>createAirportCandidateCatalog(invalid),/AIRPORT_CANDIDATES_INVALID/);
 }
});
test('operator config is optional and loads a local snapshot without provider calls',t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-airport-candidates-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,'airports.csv');
 assert.equal(configuredAirportCandidates({env:{}}),undefined);
 assert.throws(()=>configuredAirportCandidates({env:{RIHLA_AIRPORT_CANDIDATES_FILE:path}}),/AIRPORT_CANDIDATES_INVALID/);
 writeFileSync(path,csv);
 const loaded=configuredAirportCandidates({env:{RIHLA_AIRPORT_CANDIDATES_FILE:path}});
 writeFileSync(path,header+'\n'+rows[0]);
 assert.equal(loaded.lookup('AAA').length,2);
 assert.equal(configuredAirportCandidates({env:{RIHLA_AIRPORT_CANDIDATES_FILE:path}}).lookup('AAA').length,1);
});
