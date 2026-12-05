// Regenerates contracts/examples/current/edit-*.json from the real server with the
// synthetic provider fixture (no network, no paid requests): remove/move an activity,
// route-review template, place search, ready/blocked review and the reviewed save.
// Usage: node mobile/tools/gen-edit-examples.mjs
import {once} from 'node:events';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../../server/store.mjs';
import {openOperations} from '../../server/operations.mjs';
import {createServer} from '../../server/index.mjs';
import {fixtureFetch} from '../../server/device-fixture.mjs';
import generation from '../generation-form.cjs';
import places from '../place-selection.cjs';
import presentation from '../trip-presentation.cjs';

const out=new URL('../../contracts/examples/current/',import.meta.url);
const date='2027-01-02',before=Date.parse('2027-01-01T08:00:00Z'),token='synthetic-examples-token-123456';
const record=(id,name,place,start,end)=>({id,name,place,status:'tentative_review_window',planningVisitMinutes:30,planningWindows:{[date]:{start,end}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},issues:[],fields:[]});
const dir=mkdtempSync(join(tmpdir(),'rihla-examples-'));
const db=openStore(join(dir,'trip.sqlite')),ops=openOperations(join(dir,'ops.sqlite'));
let outage=false;
const fetcher=async(url,options)=>outage&&url.endsWith(':computeRoutes')?new Response(JSON.stringify({error:{message:'synthetic outage'}}),{status:503}):fixtureFetch(url,options);
const researcher=async()=>({activities:[record('park','Park','fixture-park','10:00','11:00'),record('culture','Culture','fixture-museum','13:00','14:00')],preview:{trip:{days:[]}}});
const server=createServer({store:db,observer:ops,env:{GOOGLE_MAPS_API_KEY:'synthetic-key-not-valid'},token,fetcher,generationResearcher:researcher,planningClock:()=>before});
server.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
async function req(path,data,status=200){
 const r=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},...(data===undefined?{}:{body:JSON.stringify(data)})});
 const j=await r.json();
 if(r.status!==status)throw new Error(`${path} → ${r.status} ${JSON.stringify(j)}`);
 return j;
}
const save=(name,json)=>writeFileSync(new URL(name,out),JSON.stringify(json,null,1)+'\n');
let search;
async function selection(path){
 let s=presentation.routeSelection(await req(path+'/route-review'));
 for(let i=0;i<s.days.length;i++)for(let j=0;j<s.days[i].stops.length;j++){
  search=await req('/places/preview',places.placeQuery(s.days[i].stops[j].label,'Synthetic city'));
  const p=places.selectPlace(places.candidates(search),search.places[0].placeId);
  s=presentation.changedStop(s,i,j,p.placeId,p.confirmed);
 }
 return s;
}
try{
 const {requestId}=await req('/itineraries/request-id');
 const form={...generation.initialForm(true,before),startDate:date,endDate:date,zone:'Europe/Madrid',start:'09:00',end:'18:00',fixed:[]};
 const path='/itineraries/'+requestId;
 await req('/itineraries/generate',generation.buildGeneration(form,requestId,true,before));
 const s0=await selection(path),r0=await req(path+'/route-review',s0);
 const saved=await req(path+'/approve',{reviewId:r0.reviewId,acceptTentativeActivities:true},201);
 const root='/trips/'+saved.trip.id;
 save('edit-conflict.json',await req(root+'/edit-preview',{kind:'move',baseRevision:saved.trip.revision,activityId:'park',dayId:'d1',start:960}));
 const move=await req(root+'/edit-preview',{kind:'move',baseRevision:saved.trip.revision,activityId:'park',dayId:'d1',start:630},201);
 save('edit-move.json',move);
 save('edit-add.json',await req(root+'/edit-preview',{kind:'add',baseRevision:saved.trip.revision,dayId:'d1',title:'Sunset walk',place:'fixture-viewpoint',duration:45},201));
 save('edit-needs-input.json',await req(root+'/edit-preview',{kind:'add',baseRevision:saved.trip.revision,dayId:'d1',title:'Sunset walk'}));
 const remove=await req(root+'/edit-preview',{kind:'remove',baseRevision:saved.trip.revision,activityId:'culture'},201);
 save('edit-remove.json',remove);
 const ep=root+'/proposals/'+remove.id;
 save('edit-route-template.json',await req(ep+'/route-review'));
 const s=await selection(ep);
 save('edit-places.json',search);
 outage=true;
 save('edit-route-blocked.json',await req(ep+'/route-review',s,422));
 outage=false;
 const ready=await req(ep+'/route-review',s);
 save('edit-route-ready.json',ready);
 save('edit-route-saved.json',await req(ep+'/route-approve',{reviewId:ready.reviewId}));
 console.log('examples written');
}finally{
 await new Promise(r=>server.close(r));db.close();ops.close();rmSync(dir,{recursive:true,force:true});
}
