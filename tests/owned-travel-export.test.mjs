import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';

const trip=id=>({id,revision:1,days:[{id:'d1',date:'2027-01-02',zone:'Europe/Madrid',startPlace:'fixture-base',endPlace:'fixture-base',start:540,end:1080,mode:'walk',activities:[]}],routes:[]});
test('internal travel snapshot includes owned saved records and profile, never other accounts',t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-export-')),path=join(dir,'owned.sqlite'),stores=[];
 const open=ownerId=>{const store=openOwnedStore(path,{ownerId});stores.push(store);return store};
 t.after(()=>{
  for(const store of stores){store.close()}
  rmSync(dir,{recursive:true,force:true});
 });
 const a=open('owner_A'),b=open('owner_B'),empty=open('owner_C');
 a.create(trip('a-trip'));a.create(trip('a-second'));
 b.create(trip('b-trip'));
 a.addNote('a-trip',{baseRevision:1,dayId:'d1',text:'note A'},'note-a');
 b.addNote('b-trip',{baseRevision:1,dayId:'d1',text:'private note B'},'note-b');
 const profile=a.replacePreferences({...a.getPreferences(),interests:['nature'],maxWalkKm:2});
 b.replacePreferences({...b.getPreferences(),interests:['history'],maxWalkKm:9});
 a.putProposal('pending',a.get('a-trip'),{baseRevision:2,next:{...a.get('a-trip'),revision:3}});
 a.rememberSources('City',[{url:'https://example.test/a',title:'source'}],'2027-01-01');
 const snapshot=open('owner_A').exportTravelSnapshot();
 assert.deepEqual(Object.keys(snapshot).sort((a,b)=>a.localeCompare(b)),['confirmedPlaces','preferences','scope','trips','version']);
 assert.equal(snapshot.version,1);
 assert.equal(snapshot.scope,'saved_trips_and_preferences');
 assert.deepEqual(snapshot.trips.map(r=>r.trip.id),['a-second','a-trip']);
 assert.deepEqual(snapshot.trips[1].trip,a.get('a-trip'));
 assert.equal(snapshot.trips[1].notes[0].text,'note A');
 assert.deepEqual(snapshot.preferences,profile);
 assert.deepEqual(b.exportTravelSnapshot().trips.map(r=>r.trip.id),['b-trip']);
 assert.deepEqual(empty.exportTravelSnapshot(),{version:1,scope:'saved_trips_and_preferences',trips:[],preferences:empty.getPreferences(),confirmedPlaces:[]});
 snapshot.trips[1].notes[0].text='changed in exported copy';
 snapshot.preferences.interests.push('history');
 assert.equal(a.exportTravelSnapshot().trips[1].notes[0].text,'note A');
 assert.deepEqual(a.getPreferences(),profile);
 assert.equal(a.get('a-trip').revision,2);
 assert.equal(a.getProposal('pending','a-trip').baseRevision,2);
 assert.equal(a.listSources('City').length,1);
});
