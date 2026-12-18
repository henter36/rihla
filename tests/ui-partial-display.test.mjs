import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import displayModel from '../mobile/ui/partial-display.cjs';
import reference from '../mobile/ui/reference-plan-view.cjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-partial-display.json',import.meta.url)));
const {preview,held,longer,receipt,reopened}=sample;
const context={tripId:preview.trip.id,requestId:preview.requestId,revision:preview.trip.revision};
const view=p=>displayModel.display(p,context);
for(const [status,leg] of Object.entries(sample.inboundVariants)){
 test('partial display retains appointment and next day / '+status,()=>{
  const p=structuredClone(preview);
  p.days[0].entries[2].slot.inbound=leg;
  const result=view(p);
  const row=result.days[0].cards[2];
  assert.equal(result.allowed,true);
  assert.equal(row.time,'14:30');
  assert.equal(row.leg.status,status);
  assert.equal(result.days[0].status,status);
  assert.equal(result.days[1].cards[0].time,'10:00');
  assert.match(row.leg.text,{unknown:/غير معروف/,estimated:/25 دقيقة/,verified:/14:00.*30 دقيقة/,conflict:/14:45.*15 دقيقة/}[status]);
  assert.doesNotMatch(JSON.stringify(result),/fixed-demo|demo-arrival|gap-v2/);
 });
}
test('record review overrides receipt and suppresses adjacent legs',()=>{
 const p=structuredClone(held);
 p.save=reopened.save;
 const result=view(p);
 assert.equal(result.saved,false);
 assert.equal(result.allowed,false);
 assert.equal(result.days[0].cards[3].leg,null);
 assert.doesNotMatch(JSON.stringify(result),/القصر|14:30/);
 assert.deepEqual(result.days[1],view(preview).days[1]);
});
test('uncovered days stay empty and in order',()=>{
 const result=view(longer);
 assert.equal(result.days.length,4);
 assert.deepEqual(result.days.slice(2).map(d=>d.cards),[[],[]]);
 assert.equal(result.allowed,false);
});
test('save and reopen require matching identity and revision',()=>{
 assert.deepEqual(reference.saveBody(context.revision,true),sample.saveRequest);
 assert.equal(displayModel.savedId(receipt,context),context.tripId);
 assert.throws(()=>displayModel.savedId({...receipt,bookingExecuted:true},context));
 assert.throws(()=>view(reopened));
 assert.equal(displayModel.display(reopened,{...context,recover:true}).saved,true);
 assert.deepEqual(displayModel.display(reopened,{...context,revision:2}).days,view(preview).days);
});
test('reject mixed contexts and inconsistent arrivals',()=>{
 for(const patch of [{total:0},{requestId:'other'},{canApprove:true},{days:preview.days.slice(1)}]){
  assert.throws(()=>view({...preview,...patch}));
 }
 const p=structuredClone(preview);
 p.days[0].entries[2].slot.inbound={...sample.inboundVariants.conflict,status:'verified'};
 assert.throws(()=>view(p));
});

test('only the owned summary supplies identity and revision, never a title or a cached appointment',()=>{
 const summary={id:context.tripId,revision:2,referencePlanVersion:3,readiness:'draft'};
 const route=(s,offline=false)=>displayModel.partialTarget(s,context.tripId,offline);
 assert.deepEqual(route(summary),{tripId:context.tripId,revision:2});
 for(const invalid of [undefined,{...summary,id:'other'},{...summary,revision:null}]){
  assert.ok(route(invalid).error);
 }
 assert.ok(route(summary,true).error);
 assert.equal(route({...summary,referencePlanVersion:2,readiness:'planning'}),null);
});

test('all contract modes have Arabic labels; a projected day never exposes its zone key',()=>{
 for(const [mode,label] of Object.entries({walk:'مشيًا',car:'بالسيارة',transit:'نقل عام',taxi:'سيارة أجرة',bike:'بالدراجة',rail:'بالقطار',flight:'بالطائرة',ferry:'بالعبّارة',other:'تنقّل'})){
  const p=structuredClone(preview);
  p.days[0].entries[2].slot.inbound={...sample.inboundVariants.estimated,mode};
  const day=view(p).days[0];
  assert.ok(day.cards[2].leg.text.startsWith(label));
  assert.equal(day.localTime,'بتوقيت مدريد');
  assert.equal(day.flag,'فيه انتقال تقديري');
  assert.doesNotMatch(JSON.stringify(day),/Europe\//);
 }
});

test('the banner distinguishes record review, conflicts and timing uncertainty',()=>{
 const messages=new Set([view(held).message]);
 for(const inbound of Object.values(sample.inboundVariants)){
  const p=structuredClone(preview);
  p.days=p.days.slice(0,1);p.endDate=p.startDate;
  p.days[0].entries[2].slot.inbound=inbound;
  messages.add(view(p).message);
 }
 assert.equal(messages.size,5);
 assert.equal(view(held).days[0].flag,'موعد يحتاج مراجعة');
 assert.equal(view(longer).days.at(-1).flag,'بلا برنامج');
});
