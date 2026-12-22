import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cityStops} from '../mobile/ui/whole-journey.cjs';

const sample=()=>JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-dated-destination.json',import.meta.url))).draft.journey;

test('city links target the first day and count only linked nights',()=>{
  const j=sample();
  assert.deepEqual(cityStops(j),[
    {stopId:'madrid',city:'Madrid',dayId:'d1',start:1,end:2,nights:2},
    {stopId:'sevilla',city:'Sevilla',dayId:'d3',start:3,end:4,nights:1}
  ]);
  j.dayBindings[1].lodgingGroupId=null;
  assert.equal(cityStops(j)[0].nights,1);
  assert.deepEqual(cityStops(null),[]);
});

test('return visits stay separate and home arrival is not a destination',()=>{
  const j=sample();
  j.dayBindings[1].stopId='origin';
  j.dayBindings[2].stopId='madrid';
  j.stops[1].city='Madrid';
  assert.deepEqual(cityStops(j).map(r=>[r.dayId,r.nights]),[['d1',1],['d3',0],['d4',0]]);
});
