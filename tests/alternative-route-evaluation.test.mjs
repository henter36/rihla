import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateReplacementRoutes,reviewReplacementCandidates} from '../server/alternative-route-evaluation.mjs';
import {replacementOptions,retimeReplacement} from '../server/activity-replacement.mjs';
const date='2027-01-02';
const a=(id,start,extra={})=>({id,title:id,place:id,start,duration:30,...extra});
const day={id:'d',date,zone:'Europe/Madrid',mode:'walk',start:540,end:1100,startPlace:'Base',endPlace:'Base',activities:[a('A',600),a('old',720),a('B',900,{fixed:true})]};
const trip={id:'trip',revision:1,days:[day],routes:[]};
const ids=['close','better','long','unknown','closed'];
const records=ids.map(id=>({id,name:id,place:id,status:'tentative_review_window',planningWindows:{[date]:{start:'10:00',end:'15:00'}},sourceReview:{eligibleDates:[date],excludedDates:id==='closed'?[date]:[],conflicts:[]},issues:[]}));
function option(id,score=0){
 const next=structuredClone(trip);next.days[0].activities[1]=a(id,720);
 return {candidateId:id,preferenceScore:score,proposal:{baseRevision:1,next,affected:['d']}};
}
const options=ids.map(id=>option(id,id==='better'?9:0));
const selection=new Map([...['A','B','old',...ids.filter(id=>id!=='unknown')].map(id=>[id,{label:id,placeId:id,confirmed:true}]),...['$start','$end'].map(id=>[id,{label:'Base',placeId:'Base',confirmed:true}])]);
function provider(calls,matrix={}){
 return async x=>{
  const k=x.originPlaceId+'>'+x.destinationPlaceId;calls.push(k);
  if(matrix[k]===null){throw Error('route failure');}
  return {status:'provider_response',source:'Google Maps',durationMinutes:matrix[k]??10};
 };
}
const run=(o={})=>evaluateReplacementRoutes({trip,dayId:'d',removedActivityId:'old',options,records,selection,...o.input},{route:o.route??provider([]),...o.settings});
test('five alternatives compare actual incoming, outgoing and direct route estimates, not distance; preserve fixed visit',async()=>{
 const calls=[],before=JSON.stringify([trip,options]);
 const r=await run({route:provider(calls,{'A>B':15,'A>close':5,'close>B':5,'A>better':20,'better>B':25,'A>long':100})});
 assert.deepEqual(r.options.map(x=>x.candidateId),['better','close','closed','unknown','long']);
 assert.equal(r.options[0].routeDeltaMinutes,30);assert.equal(r.options[1].routeDeltaMinutes,-5);
 assert.equal(r.options.find(x=>x.candidateId==='long').status,'local_route_conflict');
 assert.equal(r.options.find(x=>x.candidateId==='closed').reason,'VISIT_EVIDENCE_REQUIRED');
 assert.equal(r.options.find(x=>x.candidateId==='unknown').reason,'PLACE_SELECTION_REQUIRED');
 assert.equal(calls.filter(k=>k==='A>B').length,1);assert.equal(r.routeRequests,11);assert.equal(r.options[0].status,'day_route_estimate_fits');assert.equal(r.options[0].dayTravelDeltaMinutes,25);assert.equal(r.canApprove,false);assert.equal(JSON.stringify([trip,options]),before);
});
test('failed provider and exhausted request budget stay conditional; no guessed delta',async()=>{
 const r=await run({input:{options:[option('close')]},route:provider([],{'A>close':null})});
 assert.equal(r.options[0].status,'conditional');assert.equal(r.options[0].routeDeltaMinutes,null);
 const limited=await run({settings:{requestLimit:1}});assert.equal(limited.searchLimited,true);assert.equal(limited.routeRequests,1);assert.ok(limited.options.every(x=>x.status==='conditional'));
});
test('changed protected appointment and stale proposal are not route-eligible; transit without a timetable is conditional',async()=>{
 const changed=option('close');changed.proposal.next.days[0].activities[2].start++;
 const stale=option('better');stale.proposal.baseRevision=0;
 const calls=[],r=await run({input:{options:[changed,stale]},route:provider(calls)});
 assert.equal(calls.length,0);assert.ok(r.options.every(x=>x.reason==='REPLACEMENT_PROPOSAL_MISMATCH'));
 const t=structuredClone(trip);t.days[0].mode='transit';
 const o=option('close');o.proposal.next.days[0].mode='transit';
 const trans=await run({input:{trip:t,options:[o]},route:provider(calls),settings:{clock:()=>Date.parse('2027-01-01T00:00:00Z')}});
 assert.equal(trans.options[0].reason,'ROUTE_ESTIMATE_UNAVAILABLE');assert.ok(calls.length>0);
});

test('a locally feasible replacement cannot hide an unrelated return-to-base conflict',async()=>{
 const r=await run({input:{options:[option('close')]},route:provider([],{'B>Base':200})});
 assert.equal(r.options[0].status,'day_route_conflict');assert.equal(r.options[0].reason,'DAY_ROUTE_ARRIVAL_CONFLICT');assert.equal(r.options[0].routeDeltaMinutes,10);
 const missing=new Map(selection);missing.delete('$end');
 const u=await run({input:{options:[option('close')],selection:missing}});assert.equal(u.options[0].status,'conditional');assert.equal(u.options[0].reason,'PLACE_SELECTION_REQUIRED');
});
test('internal adapter evaluates actual replacement proposals including candidates beyond the legacy six-card list',async()=>{
 const candidates=Array.from({length:7},(_,i)=>({id:'candidate'+i,name:'Candidate '+i,place:'Venue '+i,status:'tentative_review_window',planningVisitMinutes:30,planningWindows:{[date]:{start:'10:00',end:'15:00'}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},issues:[],fields:[]}));
 const endpoints=new Map(selection);for(const c of candidates)endpoints.set(c.id,{label:c.place,placeId:c.id,confirmed:true});
 const matrix={};for(const c of candidates.slice(0,6))matrix['A>'+c.id]=110;
 const calls=[];const r=await reviewReplacementCandidates({trip,activityId:'old',records:candidates,selection:endpoints,planningOptions:{now:Date.parse('2027-01-01T00:00:00Z')}},{route:provider(calls,matrix)});
 assert.equal(r.evaluated,7);assert.equal(r.options.length,5);assert.equal(r.options[0].candidateId,'candidate6');assert.equal(r.options[0].status,'day_route_estimate_fits');assert.equal(r.canApprove,false);assert.equal(new Set(calls).size,calls.length);
});

test('published coordinates allow estimates but an apparent conflict at an unconfirmed point stays conditional',async()=>{
 const points=new Map(selection);
 points.set('close',{label:'close',point:{latitude:41.98,longitude:2.82},basis:'published_point'});
 const r=await run({input:{options:[option('close')],selection:points},route:async x=>({status:'provider_response',source:'Google Maps',durationMinutes:x.destinationPoint?100:10})});
 assert.equal(r.options[0].status,'conditional');assert.equal(r.options[0].reason,'PUBLISHED_POINT_ROUTE_CONFLICT');assert.ok(r.routeRequests>0);assert.equal(r.options[0].canApprove,false);
});

test('transit uses the actual local departure and full boarding timeline, with time-bound cache keys',async()=>{
 const t=structuredClone(trip);t.days[0].mode='transit';
 const o=option('close');o.proposal.next.days[0].mode='transit';
 const calls=[],clock=()=>Date.parse('2027-01-01T00:00:00Z');
 const route=async x=>{
  calls.push(x);
  const ms=Date.parse(x.departureTime);
  return {status:'provider_response',source:'Google Maps',durationMinutes:5,legs:[{steps:[{travelMode:'TRANSIT',transitDetails:{stopDetails:{departureStop:{name:'First'},arrivalStop:{name:'Second'},departureTime:new Date(ms+5*60000).toISOString(),arrivalTime:new Date(ms+20*60000).toISOString()}}}]}]};
 };
 const r=await run({input:{trip:t,options:[o]},route,settings:{clock}});
 assert.equal(r.options[0].status,'day_route_estimate_fits');assert.equal(r.options[0].routeDeltaMinutes,20);
 assert.equal(r.options[0].arrivalMinutes,670);assert.equal(r.options[0].dayTravelDeltaMinutes,0);
 assert.equal(calls.find(x=>x.originPlaceId==='A'&&x.destinationPlaceId==='close').departureTime,'2027-01-02T09:45:00.000Z');
 assert.ok(calls.every(x=>x.mode==='transit'&&x.departureTime));
 assert.equal(new Set(calls.map(x=>JSON.stringify(x))).size,calls.length);
 const shifted=structuredClone(o);shifted.proposal.next.days[0].activities[1].start=750;
 calls.length=0;
 const badFirst=async x=>{
  const result=await route(x);
  if(x.originPlaceId==='close'&&x.destinationPlaceId==='B'&&x.departureTime==='2027-01-02T11:45:00.000Z')return {...result,durationMinutes:200};
  return result;
 };
 await run({input:{trip:t,options:[o,shifted]},route:badFirst,settings:{clock}});
 assert.equal(new Set(calls.filter(x=>x.originPlaceId==='close'&&x.destinationPlaceId==='B').map(x=>x.departureTime)).size,2);
 calls.length=0;
 const expired=await run({input:{trip:t,options:[o]},route,settings:{clock:()=>Date.parse('2027-01-03T00:00:00Z')}});
 assert.equal(expired.options[0].status,'conditional');assert.equal(calls.length,0);
});

test('retiming is evaluated again at the adjusted transit departure, not assumed feasible',async()=>{
 const t=structuredClone(trip);t.days[0].mode='transit';
 const o=option('close');o.earliest=650;o.latest=870;o.duration=30;o.start=720;o.proposal.next.days[0].mode='transit';
 const calls=[],clock=()=>Date.parse('2027-01-01T00:00:00Z');
 const route=async x=>{
  calls.push(x);
  const ms=Date.parse(x.departureTime),duration=x.destinationPlaceId==='close'?80:10;
  return {status:'provider_response',source:'Google Maps',durationMinutes:duration,legs:[{steps:[{travelMode:'TRANSIT',transitDetails:{stopDetails:{departureStop:{name:'First'},arrivalStop:{name:'Second'},departureTime:new Date(ms+60000).toISOString(),arrivalTime:new Date(ms+duration*60000).toISOString()}}}]}]};
 };
 const retime=(option,start)=>{const adjusted=structuredClone(option);adjusted.start=start;adjusted.proposal.next.days[0].activities[1].start=start;return adjusted;};
 const r=await run({input:{trip:t,options:[o]},route,settings:{clock,retime}});
 assert.equal(r.options[0].status,'day_route_estimate_fits');assert.equal(r.options[0].proposedStart,730);
 const outbound=calls.filter(x=>x.originPlaceId==='close'&&x.destinationPlaceId==='B').map(x=>x.departureTime);
 assert.equal(new Set(outbound).size,2);
 assert.equal(o.proposal.next.days[0].activities[1].start,720);
});

test('an alternative may use a different gap when its preferred gap conflicts; only one card per candidate',async()=>{
 const later=option('close');later.start=970;later.proposal.next.days[0].activities=[a('A',600),a('B',900,{fixed:true}),a('close',970)];
 const primary=option('close');primary.start=720;
 const openRecords=records.map(r=>r.id==='close'?{...r,planningWindows:{[date]:{start:'10:00',end:'18:00'}}}:r);
 const calls=[],r=await run({input:{options:[primary,option('better',9),later],records:openRecords},route:provider(calls,{'A>close':150,'B>close':5,'close>Base':5})});
 const chosen=r.options.find(x=>x.candidateId==='close');
 assert.equal(chosen.status,'day_route_estimate_fits');assert.equal(chosen.baseStart,970);
 assert.equal(r.options.filter(x=>x.candidateId==='close').length,1);
 assert.equal(r.options.length,2);assert.equal(new Set(calls).size,calls.length);
 assert.deepEqual(later.proposal.next.days[0].activities[1],trip.days[0].activities[2]);
});
test('unavailable direct detour comparator does not reject a feasible complete day',async()=>{
 const r=await run({input:{options:[option('close')]},route:provider([],{'A>B':null})});
 assert.equal(r.options[0].status,'day_route_estimate_fits');assert.equal(r.options[0].routeDeltaMinutes,null);
 assert.equal(typeof r.options[0].dayTravelDeltaMinutes,'number');
});

test('walking conflict can be rescued by transit on the affected leg; mode review remains mandatory',async()=>{
 const calls=[],clock=()=>Date.parse('2027-01-01T00:00:00Z');
 const route=async x=>{
  calls.push(x);
  if(x.mode==='walk')return {status:'provider_response',source:'Google Maps',durationMinutes:x.originPlaceId==='A'&&x.destinationPlaceId==='close'?120:10};
  const ms=Date.parse(x.departureTime);
  return {status:'provider_response',source:'Google Maps',durationMinutes:15,legs:[{steps:[{travelMode:'TRANSIT',transitDetails:{stopDetails:{departureStop:{name:'First'},arrivalStop:{name:'Second'},departureTime:new Date(ms+60000).toISOString(),arrivalTime:new Date(ms+15*60000).toISOString()}}}]}]};
 };
 const r=await run({input:{options:[option('close')]},route,settings:{clock,compareModes:true}});
 assert.equal(r.options[0].status,'conditional');assert.equal(r.options[0].reason,'TRANSIT_ALTERNATIVE_REVIEW_REQUIRED');
 assert.equal(r.options[0].routeDeltaMinutes,null);assert.equal(r.options[0].dayTravelDeltaMinutes,null);assert.equal(r.canApprove,false);
 assert.deepEqual(calls.filter(x=>x.mode==='transit').map(x=>[x.originPlaceId,x.destinationPlaceId,x.departureTime]),[['A','close','2027-01-02T09:45:00.000Z']]);
 assert.equal(new Set(calls.map(x=>JSON.stringify(x))).size,calls.length);
 assert.equal(trip.days[0].mode,'walk');
});
test('missing timetable cannot rescue a route and car availability is not invented',async()=>{
 const clock=()=>Date.parse('2027-01-01T00:00:00Z'),calls=[];
 const route=async x=>{
  calls.push(x);
  if(x.mode==='walk')return {status:'provider_response',source:'Google Maps',durationMinutes:x.originPlaceId==='A'&&x.destinationPlaceId==='close'?120:10};
  return {status:'provider_response',source:'Google Maps',durationMinutes:5};
 };
 const r=await run({input:{options:[option('close')]},route,settings:{clock,compareModes:true}});
 assert.equal(r.options[0].status,'local_route_conflict');
 assert.equal(calls.filter(x=>x.mode==='transit').length,1);assert.ok(calls.every(x=>x.mode!=='car'));
 const t=structuredClone(trip);t.days[0].mode='car';
 const o=option('close');o.proposal.next.days[0].mode='car';calls.length=0;
 const car=await run({input:{trip:t,options:[o]},route:async x=>{calls.push(x);return {status:'provider_response',source:'Google Maps',durationMinutes:x.originPlaceId==='A'&&x.destinationPlaceId==='close'?120:10}},settings:{clock,compareModes:true}});
 assert.equal(car.options[0].status,'local_route_conflict');assert.ok(calls.every(x=>x.mode==='car'));
});

test('reviewed fixed-session alternative fits only its exact window; no retiming or invented fixed status',async()=>{
 const session={...records[0],id:'session',name:'Workshop',place:'Workshop venue',planningWindowBasis:'fixed_session',planningVisitMinutes:30,planningWindows:{[date]:{start:'12:15',end:'12:45'}}};
 const badDuration={...session,id:'bad-duration',name:'Wrong duration',planningVisitMinutes:20};
 const overlap={...session,id:'overlap',name:'Overlapping session',planningWindows:{[date]:{start:'14:45',end:'15:15'}}};
 const recordsForDay=[session,badDuration,overlap];
 const prepared=replacementOptions(trip,'old',recordsForDay,undefined,{now:Date.parse('2027-01-01T00:00:00Z'),fixedCandidateIds:['session'],includeAll:true,allPlacements:true});
 assert.deepEqual(prepared.options.map(o=>o.candidateId),['session']);
 const chosen=prepared.options[0],activity=chosen.proposal.next.days[0].activities.find(a=>a.id==='session');
 assert.deepEqual([activity.start,activity.duration,activity.fixed],[735,30,true]);
 assert.equal(retimeReplacement(chosen,736,recordsForDay),null);
 assert.deepEqual(chosen.proposal.next.days[0].activities.find(a=>a.id==='B'),trip.days[0].activities[2]);
 const endpoints=new Map(selection);endpoints.set('session',{label:session.place,placeId:'session',confirmed:true});
 const calls=[],args={trip,dayId:'d',removedActivityId:'old',options:[chosen],records:recordsForDay,selection:endpoints};
 const reviewed=await evaluateReplacementRoutes(args,{route:provider(calls)});
 assert.equal(reviewed.options[0].status,'day_route_estimate_fits');
 assert.equal(reviewed.canApprove,false);
 const conflict=await evaluateReplacementRoutes(args,{route:provider([],{'A>session':200})});
 assert.equal(conflict.options[0].status,'local_route_conflict');
 const forged=structuredClone(chosen);forged.proposal.next.days[0].activities.find(a=>a.id==='session').fixed=false;
 const wrong=await evaluateReplacementRoutes({...args,options:[forged]},{route:provider([])});
 assert.equal(wrong.options[0].reason,'VISIT_EVIDENCE_REQUIRED');
 assert.equal(trip.days[0].activities[1].id,'old');
});
