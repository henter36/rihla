import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseSupportSchedule} from '../server/support-diagnostics.mjs';

const visit=(id,start,duration,extra={})=>({id,kind:'activity',title:'PRIVATE_TEXT',start,duration,protected:false,completed:false,availabilityConfirmed:false,...extra});
const day=(items)=>({id:'day-1',date:'2027-01-02',zone:'Europe/Madrid',start:540,end:1080,items});
const schedule=(items)=>({caseId:'PRIVATE_CASE',tripId:'PRIVATE_TRIP',revision:3,readOnly:true,placesRedacted:true,days:[day(items)]});
test('diagnostics distinguishes temporal conflicts from missing route and availability evidence',()=>{
 const x=diagnoseSupportSchedule(schedule([
  visit('day-1-item-2',600,60,{kind:'booking',protected:true}),
  visit('day-1-item-4',630,30),
  {id:'day-1-item-5',kind:'transition',verified:false,status:'route_review_required'}
 ]));
 assert.equal(x.counts.high,1);assert.equal(x.counts.review,2);
 assert.equal(x.findings[0].code,'TIME_OVERLAP');assert.equal(x.findings[0].overlapMinutes,30);
 assert.equal(x.findings[0].evidence,'schedule_constraint');
 assert.ok(x.findings.filter(f=>f.severity==='review').every(f=>f.evidence==='missing_evidence'));
 assert.equal(x.candidates.length,1);
 assert.deepEqual(x.candidates[0],{kind:'move',baseRevision:3,dayAlias:'day-1',itemAlias:'day-1-item-4',start:540,reason:'conflict',status:'temporal_candidate',requiresValidation:true});
 assert.equal(x.canAutoApply,false);assert.equal(x.externalModelUsed,false);
 assert.ok(!JSON.stringify(x).includes('PRIVATE_'));
});
test('protected conflict, nested overlap and active day do not cause automatic repair',()=>{
 const x=diagnoseSupportSchedule(schedule([
  visit('a',600,180,{protected:true,completed:true}),
  visit('b',610,20,{protected:true}),
  visit('c',650,20),
  {id:'old',kind:'transition',verified:false,status:'historical_transition_not_rechecked'}
 ]));
 assert.equal(x.counts.critical,1);assert.equal(x.counts.high,1);
 assert.equal(x.candidates.length,0);assert.ok(!x.findings.some(f=>f.itemAliases.includes('old')));
});
test('window bounds and bounded result size; no candidate for impossible duration',()=>{
 const a=visit('long',550,500,{earliest:600,latest:700});
 const x=diagnoseSupportSchedule(schedule([a]));
 assert.equal(x.findings[0].code,'OUTSIDE_WINDOW');assert.equal(x.candidates.length,0);
 const many=diagnoseSupportSchedule(schedule(Array.from({length:120},(_,i)=>({id:'edge-'+i,kind:'transition',verified:false}))));
 assert.equal(many.findings.length,100);assert.equal(many.counts.review,120);assert.equal(many.findingsTruncated,true);
 assert.throws(()=>diagnoseSupportSchedule({revision:1,days:[]}),{code:'SUPPORT_DIAGNOSIS_INPUT_INVALID'});
});
