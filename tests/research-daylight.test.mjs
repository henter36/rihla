import test from 'node:test';
import assert from 'node:assert/strict';
import {daylightWindow} from '../server/research-daylight.mjs';
import {minute} from '../server/research-calendar.mjs';
const point={latitude:41.98,longitude:2.82},zone='Europe/Madrid';
test('seasonal daylight bounds use local civil time, not UTC or fixed opening hours',()=>{
 const winter=daylightWindow('2027-01-02',point,zone),summer=daylightWindow('2027-06-21',point,zone);
 assert.ok(minute(winter.start)>=480&&minute(winter.start)<=540);assert.ok(minute(winter.end)>=990&&minute(winter.end)<=1080);
 assert.ok(minute(summer.start)>=360&&minute(summer.start)<=450);assert.ok(minute(summer.end)>=1260&&minute(summer.end)<=1380);
 assert.equal(winter.basis,'approximate_geometric_daylight');
 assert.ok(minute(summer.end)-minute(summer.start)>minute(winter.end)-minute(winter.start));
});
test('invalid date, coordinates, zone and polar day/night stay unresolved',()=>{
 for(const [d,p,z] of [['2027-02-30',point,zone],['2027-01-02',{latitude:91,longitude:0},zone],['2027-01-02',point,'Bad/Zone'],['2027-01-02',{latitude:89,longitude:0},'UTC'],['2027-06-21',{latitude:89,longitude:0},'UTC']])assert.equal(daylightWindow(d,p,z),null);
});
test('local daylight follows daylight saving rather than a fixed offset',()=>{
 const before=daylightWindow('2027-03-27',point,zone),after=daylightWindow('2027-03-28',point,zone);
 assert.ok(minute(after.start)-minute(before.start)>=50);assert.ok(minute(after.end)-minute(before.end)>=50);
});
