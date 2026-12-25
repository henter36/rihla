import test from 'node:test';
import assert from 'node:assert/strict';
import {fromDraft,fromTripModel,planView} from '../mobile/ui/reference-plan-view.cjs';
import {referenceDayView} from '../mobile/ui/reference-day-view.cjs';
import {daySequence} from '../mobile/ui/whole-journey.cjs';

process.env.EXPO_PUBLIC_RIHLA_APP_MODE='traveler-general';
function draft(fields={}){
 const leg={id:'l',fromId:'d:start',toId:'d:end',mode:null,durationMinutes:null,
  duration:{basis:'unknown'},departAt:null,arriveAt:null,...fields};
 const day={id:'d',date:'2027-03-14',zone:'Europe/Zurich',city:'A',start:480,end:900,
  visits:[],legs:[leg],preliminaryOptions:[]};
 const referencePlan={strategy:'reference_model',readiness:'conditional',days:[day],issues:[],sources:[]};
 const journey={version:'general-v4',bookingExecuted:false,estimatedTotalCost:null,referencePlan,
  stops:[{id:'a',city:'A'}],dayBindings:[{dayId:'d',stopId:'a'}],outbound:{stopId:'a'},return:{stopId:'a'},
  intercity:[],lodging:[],pendingTravelDates:[]};
 return {journey,status:'itinerary_draft',bookingExecuted:false,trip:{revision:1},canApprove:true};
}
function views(value){
 const original=structuredClone(value);
 const preview=fromDraft(value);
 assert.ok(preview?.canSave);
 const saved=fromTripModel({kind:'private_reference_trip',journey:structuredClone(value.journey)});
 const first=planView(preview.plan,preview.journey).days[0].items[0];
 const second=referenceDayView({...saved,dayId:'d'}).items[0];
 assert.equal(first.type,'leg');
 assert.equal(second.type,'leg');
 assert.equal(second.window,first.window);
 assert.deepEqual(value,original);
 return [first,second];
}
test('declared null mode and duration remain unknown before and after save',()=>{
 const [a,b]=views(draft());
 assert.equal(a.text,'وسيلة التنقل غير محددة · المدة غير محددة');
 assert.equal(b.mode,a.text);
 assert.equal(b.minutes,null);
 assert.match(a.window,/وقت المغادرة غير محدد.*وقت الوصول غير محدد/);
});
test('local times survive saving, including an unverified leg and a known duration with no mode',()=>{
 for(const status of ['unverified','estimated']){
  const [a,b]=views(draft({status,mode:'rail',durationMinutes:30,departAt:'2027-03-14T08:30:00Z',arriveAt:'2027-03-14T09:00:00Z'}));
  assert.match(a.window,/09:30.*10:00/);
  assert.equal(b.minutes,30);
  if(status==='unverified')assert.match(a.text,/غير متحقق/);
 }
 const [a,b]=views(draft({durationMinutes:20,arriveAt:'2027-03-14T09:00:00Z'}));
 assert.match(a.text,/وسيلة التنقل غير محددة/);
 assert.match(b.window,/وقت المغادرة غير محدد.*10:00/);
 assert.equal(b.minutes,20);
});
test('missing fields, invalid times and server refusal still block approval',()=>{
 for(const invalid of [{mode:undefined},{mode:''},{departAt:undefined},{durationMinutes:-1},
  {duration:{basis:'traveler'}},{durationMinutes:10,departAt:'2027-03-14T10:00Z',arriveAt:'2027-03-14T09:00Z'}]){
  assert.equal(fromDraft(draft(invalid)),null);
 }
 assert.equal(fromDraft({...draft(),canApprove:false}).canSave,false);
});
test('general legs retain supplied order across transfer anchors and incomplete chains',()=>{
 const journey={version:'general-v4'};
 const day={id:'d',visits:[{id:'v'}],legs:[{id:'a',fromId:'out:to',toId:'v'},{id:'b',fromId:'v',toId:'back:from'}]};
 const order=()=>daySequence(day,journey).map(r=>(r.leg??r.visit).id);
 assert.deepEqual(order(),['a','v','b']);
 day.legs.shift();
 assert.deepEqual(order(),['v','b']);
 day.legs=[];
 assert.deepEqual(order(),['v']);
});

import {readiness,concerns,promote,canPromote} from '../mobile/ui/general-readiness.cjs';
const allowed={canSaveDraft:true,canApprove:true,approvalBlockers:[],draftBlockers:[]};
test('V4 separates unresolved transfer, unsafe identity, and legacy review',()=>{
 const item={code:'LEG_MISSING',dayId:'d'};
 const decision=readiness({...allowed,canApprove:false,approvalBlockers:[item]},'preview');
 const source={...draft(),decision,canSaveDraft:true,canApprove:false};
 const view=fromDraft(source);
 assert.equal(view.canSave,true);
 assert.equal(view.draftOnly,true);
 assert.match(concerns(decision,view.plan.days)[0],/14 مارس 2027 · انتقال ناقص/);
 assert.equal(canPromote({...source,revision:2}),false);
 const conflict={code:'GENERAL_ID_CONFLICT'};
 const blocked=readiness({...allowed,draftBlockers:[conflict],approvalBlockers:[conflict]},'preview');
 assert.equal(fromDraft({...source,decision:blocked}).canSave,false);
 assert.equal(readiness({canSave:true},'preview'),null);
 assert.equal(fromDraft(draft()).draftOnly,undefined);
 assert.equal(readiness({canSaveDraft:true},'preview').canSaveDraft,false);
});
test('approval of a saved revision survives lost receipt by one read, never retries the write',async()=>{
 const model={...draft(),id:'trip',requestId:'request',revision:3,decision:readiness(allowed,'draft')};
 const next={...model,revision:4,decision:readiness(allowed,'conditional')};
 const calls=[];
 const api={post:async(path,body)=>{calls.push([path,body]);throw Object.assign(new Error('lost'),{unverifiedReceipt:true})},
  get:async path=>{calls.push(path);return next}};
 assert.equal(await promote(api,model),next);
 assert.equal(await promote(api,next),null);
 assert.equal(await promote(api,{...model,decision:readiness({...allowed,canApprove:false},'draft')}),null);
 assert.deepEqual(calls,[['/trips/trip/approve-draft',{baseRevision:3}],'/trips/trip/model']);
 for(const change of [{id:'other'},{requestId:'other'},{revision:5},{journey:{}},{decision:model.decision}]){
  assert.equal(await promote({post:async()=>{},get:async()=>({...next,...change})},model),null);
 }
});
