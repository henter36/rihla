import test from 'node:test';
import assert from 'node:assert/strict';
import {validateReturnPlanRequest} from '../server/return-plan-request.mjs';
import {returnPlanPreview} from '../server/return-plan-preview.mjs';
import {assertSchema} from './contract-response-check.mjs';
const base={baseRevision:3};
const ticket={airport:'IST',departureAt:'2027-01-05T02:00:00+03:00',zone:'Europe/Istanbul'};
test('return request accepts contract fields, all origin variants and explicit offsets',()=>{
 const cases=[base,{...base,manualDeparture:ticket,bookingItemId:'b',segmentId:'s',mode:'taxi',routeBufferMinutes:0},
  {...base,origin:{kind:'last_lodging'},destination:{kind:'home_base'}},
  {...base,origin:{kind:'selected_place',placeId:'p'},destination:{kind:'selected_place',placeId:'q'}},
  {...base,origin:{kind:'current_location',locationConsent:true,latitude:24.7,longitude:46.7},requestedLeaveAt:ticket.departureAt}];
 for(const input of cases){assertSchema('ReturnPlanPreviewRequest',input);assert.deepEqual(validateReturnPlanRequest(input),input)}
});
test('invalid return request is rejected before reading trip or trusted context',()=>{
 const invalid=[null,[],{}, {...base,baseRevision:0},{...base,ownerId:'other'},{...base,observations:[]},
  {...base,origin:{kind:'current_location',locationConsent:false,latitude:24.7,longitude:46.7}},
  {...base,origin:{kind:'current_location',locationConsent:true,latitude:91,longitude:0}},
  {...base,origin:{kind:'last_lodging',placeId:'injected'}},
  {...base,destination:{kind:'home_base',latitude:1}},
  {...base,manualDeparture:{...ticket,departureAt:'2027-01-05T02:00:00'}},
  {...base,manualDeparture:{...ticket,departureAt:'2027-02-30T02:00:00Z'}},
  {...base,manualDeparture:{...ticket,source:'provider'}},
  {...base,routeBufferMinutes:-1},{...base,mode:'flight'},{...base,requestedLeaveAt:'invalid'}];
 for(const input of invalid){
  assert.throws(()=>validateReturnPlanRequest(input),{code:'RETURN_INPUT_INVALID',status:400});
  assert.throws(()=>returnPlanPreview(null,input),{code:'RETURN_INPUT_INVALID',status:400});
 }
});
