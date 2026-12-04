import test from 'node:test';
import assert from 'node:assert/strict';
import {adaptationTemplate,assessAdaptation} from '../server/research-adaptation.mjs';
const date='2027-01-02',next='2027-01-03',now=Date.parse('2027-01-02T07:00:00Z');
const a={id:'a',title:'Park',place:'Park',start:540,duration:60,earliest:540,latest:1200};
const day=(id,date,activities)=>({id,date,zone:'Europe/Madrid',start:540,end:1200,activities,startPlace:'Hotel',endPlace:'Hotel',mode:'walk'});
const record={id:'a',name:'Park',place:'Park',status:'tentative_review_window',issues:[],planningWindows:{[date]:{start:'09:00',end:'20:00'},[next]:{start:'09:00',end:'20:00'}},sourceReview:{eligibleDates:[date,next],excludedDates:[],conflicts:[]}};
const signal=(extra={})=>({id:'s1',kind:'rain',severity:'disruptive',scope:'day',date,start:540,end:720,checkedAt:'2027-01-02T06:00:00Z',validUntil:'2027-01-02T10:00:00Z',source:'User supplied weather report',basis:'Reported rain',...extra});
function fixture({activity=a,rec=record,signals=[signal()],setting='outdoor',preferences,other=[]}={}){
 const saved={result:{preview:{trip:{id:'trip',revision:1,days:[day('d1',date,[activity,...other]),day('d2',next,[])],routes:[]},activityPreferences:preferences},activities:[rec]}};
 const report={...adaptationTemplate(saved),signals,exposure:setting?[{id:'a',name:'Park',place:'Park',setting,basis:'User description'}]:[]};
 return {saved,report};
}
const run=f=>assessAdaptation(f.saved,f.report,{now});
test('outdoor rain suggests reviewed later window without mutating trip',()=>{const f=fixture(),before=JSON.stringify(f);const r=run(f);assert.equal(r.affected[0].action,'reschedule_review');assert.equal(r.affected[0].alternatives[0].start,720);assert.equal(r.canApprove,false);assert.equal(r.providerRequests,0);assert.equal(JSON.stringify(f),before)});
test('indoor or unknown setting is not presumed safe or automatically moved',()=>{assert.equal(run(fixture({setting:'indoor'})).affected[0].impacts[0].action,'access_review');assert.equal(run(fixture({setting:null})).affected[0].impacts[0].action,'review_required')});
test('severe report applies even to indoor activities; protected bookings never moved',()=>{const r=run(fixture({setting:'indoor',activity:{...a,bookingKey:'book'},signals:[signal({severity:'severe'})]}));assert.equal(r.affected[0].action,'protected_activity_contact_provider');assert.equal(r.affected[0].alternatives.length,0)});
test('completed activity remains history',()=>assert.equal(run(fixture({activity:{...a,completed:true}})).affected[0].action,'completed_history_unchanged'));
test('stale reports not used to move visits',()=>{const r=run(fixture({signals:[signal({checkedAt:'2027-01-01T18:00:00Z'})]}));assert.equal(r.staleSignals.length,1);assert.equal(r.affected.length,0)});
test('closure scoped to other place does not affect visit',()=>assert.equal(run(fixture({signals:[signal({kind:'closure',scope:'place',place:'Other'})]})).affected.length,0));
test('closure and excluded alternative date prevent unsupported rescheduling',()=>{const r=run(fixture({rec:{...record,sourceReview:{...record.sourceReview,excludedDates:[next]}},signals:[signal({kind:'closure',start:0,end:1440})]}));assert.equal(r.affected[0].action,'no_supported_alternative')});
test('route disruption outside visit hours still requires day route review',()=>{const r=run(fixture({signals:[signal({kind:'route_disruption',start:700,end:720})]}));assert.equal(r.routeReviews.length,1);assert.equal(r.affected.length,0)});
test('minimum gap and daily preferences preserved when proposing alternatives',()=>{const b={id:'b',title:'Visit',place:'Other',start:720,duration:60};const r=run(fixture({other:[b],preferences:{minGapMinutes:30}}));assert.equal(r.affected[0].alternatives[0].start,810)});
test('mismatched revision and future report are rejected',()=>{const f=fixture();f.report.baseRevision=2;assert.throws(()=>run(f),{code:'ADAPTATION_REPORT_MISMATCH'});assert.throws(()=>run(fixture({signals:[signal({checkedAt:'2027-01-02T09:00:00Z'})]})),{code:'INVALID_SIGNAL_TIME'})});
test('past start cannot be rescheduled as a future activity',()=>{const f=fixture();const r=assessAdaptation(f.saved,f.report,{now:Date.parse('2027-01-02T09:00:00Z')});assert.equal(r.affected[0].action,'in_progress_or_past_review')});
