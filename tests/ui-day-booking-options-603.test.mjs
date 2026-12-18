import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gapsView} from '../mobile/ui/mail-model.cjs';

const sample = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/trip-gaps.json',import.meta.url),'utf8'));
const now = Date.parse(sample.checkedAt);
const day = (gaps, id='d1') => gapsView(gaps,now,id,sample.tripId);
function flight(changes, time=now) {
  const copy = structuredClone(sample);
  Object.assign(copy.items[0].options[0],changes);
  return gapsView(copy,time,'d1',sample.tripId)[0].options[0];
}

test('saved programs show only matching trip and day options, including trip-wide gaps',()=>{
  assert.deepEqual(day(sample).map(g=>g.id),['gap-arrival']);
  assert.deepEqual(day(sample,'d3')[0].options.map(o=>o.kind),['فندق','فندق']);
  assert.deepEqual(day(sample,'d2'),[]);
  assert.equal(day(sample,null),null);
  assert.equal(day({...sample,tripId:'other'}),null);
  assert.equal(day(null),null);
  const all = {...sample,items:[{...sample.items[0],dayIds:[]}]};
  assert.equal(day(all,'d2').length,1);
});

test('prices need a named source, valid reading time and usable amount and currency',()=>{
  for(const change of [{source:' '},{retrievedAt:null},{retrievedAt:'2026-12-06'},
    {retrievedAt:'2026-02-30T01:00:00Z'},{retrievedAt:'2026-12-06T07:00:01Z'},
    {price:{amount:-1,currency:'SAR'}},{price:{amount:20,currency:'?'}},{price:null}]){
    assert.equal(flight(change).facts,null);
  }
  assert.equal(flight({}).facts,'نحو 1,450 ريال');
  assert.match(flight({},now+48*3600000).source,/6 ديسمبر 2026/);
  assert.match(flight({},now+2*3600000).source,/قبل ساعتين/);
});

test('unusable options cannot hide the schedule or create an unsafe provider link',()=>{
  for(const url of ['data:text/plain,untrusted','http://partner.example','https://name@partner.example',null]){
    assert.equal(flight({url}).url,null);
  }
  assert.equal(flight({url:'https://partner.example/path'}).url,'https://partner.example/path');
  const gaps=day({...sample,items:[null,{}, {...sample.items[0],options:[null,{kind:'bad'}]}]});
  assert.equal(gaps.length,1);
  assert.equal(gaps[0].options.length,0);
  assert.equal(gaps[0].empty,'لا اقتراحات متاحة الآن.');
});
