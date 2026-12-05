import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {projectTrip} from '../server/trip-model.mjs';
const now=Date.parse('2027-01-01T08:00:00Z');
const day=n=>({id:'d'+n,date:'2027-01-0'+(n+1),zone:'Europe/Madrid',start:540,end:1080,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[{id:'a'+n,title:'Visit',place:'Museum',start:660,duration:30}]});
const trip=id=>({id,revision:1,days:[day(1),day(2)],routes:[]});
function rows(t,id){
 const day=projectTrip(t).days.find(d=>d.id===id),visit=day.items.find(i=>i.kind==='activity');
 return [{dayId:id,stopId:'$start',label:day.startPlace,placeId:'base-start'},{dayId:id,stopId:visit.id,label:visit.place,placeId:'museum-'+id},{dayId:id,stopId:'$end',label:day.endPlace,placeId:'base-end'}];
}
test('approved schedule transaction stores only owner-scoped exact stations and cascades deletion',t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-confirmed-places-')),path=join(dir,'owned.sqlite'),stores=[];
 const open=ownerId=>{const s=openOwnedStore(path,{ownerId,clock:()=>now});stores.push(s);return s};
 t.after(()=>{
  for(const s of stores){s.close()}
  rmSync(dir,{recursive:true,force:true});
 });
 const a=open('owner_A'),b=open('owner_B'),initial=trip('trip-A');
 a.create(initial);b.create(trip('trip-B'));
 const first=rows(initial,'d1'),second=rows(initial,'d2');
 assert.deepEqual(a.listConfirmedPlaces(initial.id),[]);
 assert.equal(a.saveRouteReviewed({...initial,revision:2},1,[],'p1',['d1','d2'],[...first,...second]),true);
 const saved=open('owner_A').listConfirmedPlaces(initial.id);
 assert.equal(saved.length,6);
 assert.equal(saved.find(x=>x.dayId==='d1'&&x.stopId==='$start').placeId,'base-start');
 assert.equal(saved.find(x=>x.dayId==='d1'&&x.stopId==='$end').placeId,'base-end');
 assert.ok(saved.every(x=>x.savedAt===new Date(now).toISOString()));
 assert.deepEqual(b.listConfirmedPlaces(initial.id),[]);
 assert.deepEqual(b.listConfirmedPlaces('trip-B'),[]);
 const current=a.get(initial.id),next={...current,revision:3};
 assert.throws(()=>a.saveRouteReviewed(next,2,[],'p2',['d1'],[{...first[0],point:{latitude:1,longitude:2}}]),{code:'CONFIRMED_PLACE_INVALID'});
 assert.equal(a.get(initial.id).revision,2);
 assert.deepEqual(a.listConfirmedPlaces(initial.id),saved);
 const rejected=saved.find(x=>x.dayId==='d1'&&x.stopId==='$start');
 assert.equal(b.forgetObsoleteConfirmedPlace(initial.id,2,rejected),false);
 assert.equal(a.forgetObsoleteConfirmedPlace(initial.id,1,rejected),false);
 assert.equal(a.forgetObsoleteConfirmedPlace(initial.id,2,{...rejected,placeId:'different'}),false);
 assert.equal(a.saveRouteReviewed(next,2,[],'p2',['d1'],[{...first[0],placeId:'new-start'}]),true);
 assert.equal(a.listConfirmedPlaces(initial.id).length,4);
 assert.equal(a.listConfirmedPlaces(initial.id).find(x=>x.dayId==='d1').placeId,'new-start');
 assert.equal(a.forgetObsoleteConfirmedPlace(initial.id,2,rejected),false);
 assert.equal(a.forgetObsoleteConfirmedPlace(initial.id,3,rejected),false);
 const currentStop=a.listConfirmedPlaces(initial.id).find(x=>x.dayId==='d2'&&x.stopId==='$end');
 assert.equal(a.forgetObsoleteConfirmedPlace(initial.id,3,currentStop),true);
 assert.equal(a.forgetObsoleteConfirmedPlace(initial.id,3,currentStop),false);
 assert.equal(a.listConfirmedPlaces(initial.id).length,3);
 assert.equal(a.saveRouteReviewed(next,2,[],'stale',['d1'],first),false);
 const renamed=structuredClone(a.get(initial.id));renamed.revision=4;renamed.days[0].startPlace='Different base';
 assert.equal(a.save(renamed,3),true);
 assert.equal(a.listConfirmedPlaces(initial.id).some(x=>x.dayId==='d1'),false);
 const raw=new DatabaseSync(path);
 try{
  raw.exec('PRAGMA foreign_keys=ON');
  raw.prepare('DELETE FROM owned_trips WHERE owner_id=? AND id=?').run('owner_A',initial.id);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM owned_confirmed_places WHERE trip_id=?').get(initial.id).n,0);
 }finally{raw.close()}
 assert.deepEqual(a.listConfirmedPlaces(initial.id),[]);
 assert.ok(b.get('trip-B'));
});
