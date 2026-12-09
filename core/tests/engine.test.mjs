import test from 'node:test';import assert from 'node:assert/strict';
import {assess,propose,approve,importBooking} from '../dist/engine.js';
const day=(id,startPlace,endPlace,activities=[],mode='car')=>({id,date:id==='d1'?'2027-01-01':'2027-01-02',zone:'Europe/Madrid',startPlace,endPlace,start:480,end:1260,mode,activities});
const a=(id,place,start,duration,extra={})=>({id,title:id,place,start,duration,...extra});
const r=(from,to,minutes,extra={})=>({from,to,minutes,mode:'car',evidence:'verified',...extra});
const trip=()=>({id:'t',revision:1,days:[day('d1','A','B',[a('visit','C',540,60),a('lunch','B',750,60,{fixed:true})]),day('d2','B','B')],routes:[r('A','C',30),r('C','B',30),r('A','B',50)]});
test('baseline has no conflicts',()=>assert.deepEqual(assess(trip()),[]));
test('delay moves flexible activity without mutating source',()=>{const t=trip(),p=propose(t,{kind:'delay',day:'d1',minutes:60});assert.equal(t.days[0].activities[0].start,540);assert.equal(p.next.days[0].activities[0].start,570);assert.equal(p.next.days[0].activities[1].start,750);assert.equal(approve(t,p).revision,2);});
test('delay conflicting with fixed booking blocks approval',()=>{const t=trip(),p=propose(t,{kind:'delay',day:'d1',minutes:210});assert.ok(p.issues.some(x=>x.code==='ARRIVAL_CONFLICT'));assert.throws(()=>approve(t,p));});
test('protected item cannot be removed or replaced',()=>{const t=trip();assert.throws(()=>propose(t,{kind:'remove',day:'d1',id:'lunch'}));assert.throws(()=>propose(t,{kind:'replace',day:'d1',id:'lunch',activity:a('n','B',750,30)}));});
test('moved overnight destination affects next day',()=>{const t=trip(),p=propose(t,{kind:'endPlace',day:'d1',place:'Z'});assert.ok(p.affected.includes('d2'));assert.ok(p.issues.some(x=>x.code==='DAY_CONTINUITY'));assert.throws(()=>approve(t,p));});
test('unverified route blocks approval instead of guessing',()=>{const t=trip(),p=propose(t,{kind:'replace',day:'d1',id:'visit',activity:a('new','Z',540,60)});assert.ok(p.issues.some(x=>x.code==='ROUTE_UNVERIFIED'));assert.throws(()=>approve(t,p));});
test('missing next transit departure is detected',()=>{const t={id:'t',revision:1,days:[day('d1','A','B',[a('visit','B',600,60)],'transit')],routes:[r('A','B',30,{mode:'transit',dayId:'d1',departure:500,arrival:530})]};assert.deepEqual(assess(t),[]);const p=propose(t,{kind:'delay',day:'d1',minutes:60});assert.ok(p.issues.some(x=>x.code==='ROUTE_UNVERIFIED'));});
test('booking attaches to day and duplicate import is idempotent',()=>{const t=trip(),b={provider:'Example',reference:'abc',day:'d2',title:'Restaurant',place:'B',start:800,duration:60,status:'confirmed',evidence:'user'};const x=importBooking(t,b);assert.equal(x.trip.days[1].activities[0].fixed,true);assert.equal(x.evidence,'user');assert.equal(importBooking(x.trip,b).imported,false);assert.throws(()=>importBooking(t,{...b,status:'pending'}));});
test('stale revision cannot be approved',()=>{const t=trip(),p=propose(t,{kind:'remove',day:'d1',id:'visit'});assert.throws(()=>approve({...t,revision:2},p));});
test('estimated route not treated as verified',()=>{const t=trip();t.routes[0].evidence='estimate';assert.ok(assess(t).some(x=>x.code==='ROUTE_UNVERIFIED'));});

test('booking evidence persists and cannot be upgraded by duplicate',()=>{const b={provider:'X',reference:'z',day:'d2',title:'Restaurant',place:'B',start:800,duration:60,status:'confirmed',evidence:'user'};const x=importBooking(trip(),b);assert.equal(x.trip.days[1].activities[0].bookingEvidence,'user');assert.equal(importBooking(x.trip,{...b,evidence:'provider'}).evidence,'user');});

test('delay keeps unrelated unverified days out of the affected scope without hiding warnings',()=>{
 const t=trip();t.routes=[];t.days[1].activities.push(a('other','D',700,30));
 const p=propose(t,{kind:'delay',day:'d1',minutes:5});
 assert.deepEqual(p.affected,['d1']);assert.ok(p.issues.some(x=>x.day==='d2'&&x.code==='ROUTE_UNVERIFIED'));
 assert.deepEqual(p.next.days[1],t.days[1]);assert.throws(()=>approve(t,p));
 t.days[1].activities.push(a('overlap','D',710,30));
 assert.ok(propose(t,{kind:'delay',day:'d1',minutes:5}).affected.includes('d2'));
});
