import test from 'node:test';
import assert from 'node:assert/strict';
import routes from '../mobile/ui/day-route-map.cjs';
const {routeRows,compareLeg,demoRoute}=routes;
const leg={id:'a',kind:'transport',start:'09:30',end:'10:00',from:{name:'Hotel'},to:{name:'Museum'},mode:'walk'};
const fixed={id:'b',kind:'activity',title:'Reservation',start:'10:00',end:'11:00'};
test('a preview targets one original leg without rebuilding any day or moving a reservation',()=>{
 const days=[{schedule:[leg,fixed,{...leg,id:'c',start:'11:00',end:'11:50'}]},{schedule:[fixed]}];
 const original=structuredClone(days);
 const rows=routeRows(days[0]);
 assert.deepEqual(rows.map(r=>r.id),['a','b','c']);
 const calls=[];
 const options=compareLeg(rows[0],input=>{calls.push(input);return demoRoute(input)});
 assert.deepEqual(calls.map(c=>c.mode),['car','walk','transit']);
 assert.ok(calls.every(c=>c.departureTime==='09:30'&&c.origin==='Hotel'&&c.destination==='Museum'));
 assert.deepEqual(options.map(o=>o.arrival),['09:42',null,'09:54']);
 assert.equal(options[1].excess,12);
 assert.deepEqual(days,original);
});
test('do not invent endpoints, implicit transfers, distances or a missing service',()=>{
 const rows=routeRows({schedule:[fixed,{...leg,from:null}]});
 for(const row of rows)assert.deepEqual(compareLeg(row,()=>assert.fail()),[]);
 const row=routeRows({schedule:[leg]})[0];
 assert.deepEqual(compareLeg(row),[]);
 const result=compareLeg(row,({mode})=>mode==='walk'?{durationMinutes:15}:null);
 assert.equal(result[1].meters,null);
 assert.equal(result[2].available,false);
});
test('respect the next event and withhold arrival for ambiguous clocks',()=>{
 const first=changes=>compareLeg(routeRows({schedule:[{...leg,...changes},fixed]})[0],demoRoute);
 assert.equal(first({end:'11:30'})[1].excess,12);
 for(const change of [{start:null},{end:null},{start:'23:45',end:'00:20'},{start:'26:45'}]){
  assert.ok(first(change).every(o=>o.excess===null&&o.arrival===null));
 }
});
