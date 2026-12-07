import test from 'node:test';
import assert from 'node:assert/strict';
import {entranceSelectionAudit,entranceRouteSummary} from '../server/generation-entrance-readiness.mjs';
const date='2027-01-02',point={latitude:41.98,longitude:2.82},stop={id:'a',title:'Park',place:'Valley',start:600,duration:30};
const record={id:'a',name:'Park',place:'Valley',status:'tentative_review_window',planningWindowBasis:'daylight_estimate',planningEntrance:{name:'North gate',...point},planningWindows:{[date]:{start:'09:00',end:'17:00'}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},issues:[]};
const preview={trip:{days:[{id:'d',date,activities:[stop]}]},model:{days:[{id:'d',items:[{id:'item-a',activityId:'a',kind:'activity'}]}]}};
const selection={days:[{dayId:'d',stops:[{id:'item-a',label:'Valley',point,confirmed:true}]}]};
const route={rows:[{dayId:'d',activityId:'a',routeStatus:'adjacent_routes_estimate_reviewed'}]};
test('exact selected entrance and visit window match only when adjacent route is reviewed',()=>{
 const rows=entranceSelectionAudit(preview,[record],selection);
 assert.deepEqual(rows,[{dayId:'d',activityId:'a',windowMatches:true,entranceMatches:true}]);
 assert.deepEqual(entranceRouteSummary(rows,route),{matched:1,total:1});
 assert.deepEqual(entranceRouteSummary(rows,{rows:[]}),{matched:0,total:1});
});
test('same venue label, place ID or a different coordinate is not entrance proof',()=>{
 for(const s of [{id:'item-a',label:'Valley',placeId:'generic',confirmed:true},{...selection.days[0].stops[0],point:{latitude:41.99,longitude:2.82}},{...selection.days[0].stops[0],confirmed:false},{...selection.days[0].stops[0],id:'other'}]){
  const rows=entranceSelectionAudit(preview,[record],{days:[{dayId:'d',stops:[s]}]});
  assert.equal(rows[0].entranceMatches,false);assert.deepEqual(entranceRouteSummary(rows,route),{matched:0,total:1});
 }
});
test('stale or excluded visit window cannot be counted even for the exact entrance',()=>{
 for(const c of [{...record,sourceReview:{...record.sourceReview,excludedDates:[date]}},{...record,planningWindows:{[date]:{start:'11:00',end:'17:00'}}},{...record,name:'Other'}]){
  const rows=entranceSelectionAudit(preview,[c],selection);assert.equal(rows[0].windowMatches,false);assert.deepEqual(entranceRouteSummary(rows,route),{matched:0,total:1});
 }
});
