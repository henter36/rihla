import test from 'node:test';
import assert from 'node:assert/strict';
import nt from '../mobile/ui/new-trip-model.cjs';
import base from '../mobile/ui/day-base.cjs';
import {assertSchema} from './contract-response-check.mjs';

const now=Date.parse('2026-12-18T12:00:00Z');
const id='11111111-1111-4111-8111-111111111111';
const form={...nt.initialForm(now),destination:'مدريد'};
const point=base.pointChoices(form)[0];

test('a day point is chosen explicitly and is never a lodging or booking input',()=>{
  assert.equal(point,'ساحة بويرتا ديل سول، مدريد');
  assert.equal(base.pointChoices({...form,destination:'Madrid'})[0],point);
  assert.match(nt.check(form,now),/نقطة/);
  const selected=base.changeBase(form,'dayPoint',point);
  assert.equal(selected.basePlace,'');
  const body=nt.buildRequest(selected,id,now);
  assertSchema('GenerationInput',body);
  assert.equal(body.planning.basePlace,point);
  assert.deepEqual(body.fixedAppointments,[]);
  assert.equal('dayPoint' in body,false);
  assert.equal(nt.check(selected,now),null);
  assert.notEqual(nt.attemptKey(selected,now),nt.attemptKey({...selected,dayPoint:'محطة أخرى'},now));
});

test('a supplied stay takes precedence, and clearing it cannot silently resurrect a previous point',()=>{
  const initial={...form,dayPoint:point};
  const known=base.changeBase(initial,'basePlace','فندق المسافر');
  assert.equal(known.dayPoint,'');
  assert.equal(nt.buildRequest({...known,dayPoint:point},id,now).planning.basePlace,'فندق المسافر');
  assert.match(nt.check(base.changeBase(known,'basePlace',''),now),/نقطة/);
  assert.equal(base.changeBase(initial,'destination','برشلونة').dayPoint,'');
});

test('unknown or multiple cities do not inherit a suggested city; an appointment can supply the point',()=>{
  const fixed={date:form.startDate,title:'موعد محدد',place:'مركز الفنون',start:'12:00',duration:'60'};
  const other={...form,destination:'مدريد، برشلونة',zone:'Europe/Madrid'};
  assert.deepEqual(base.pointChoices(other),[]);
  assert.deepEqual(base.pointChoices({...other,fixed:[fixed]}),[fixed.place]);
  const request=nt.buildRequest({...other,fixed:[fixed],dayPoint:fixed.place},id,now);
  assert.equal(request.planning.basePlace,fixed.place);
  assert.equal(request.fixedAppointments[0].start,720);
  assert.equal(request.fixedAppointments[0].place,fixed.place);
  for(const dayPoint of ['   ','x'.repeat(301),'bad\npoint']){
    assert.ok(nt.check({...other,dayPoint},now));
  }
});
