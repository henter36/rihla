import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateCoverage} from '../server/research-quality.mjs';
test('quality measures union of visit intervals, excluding overlap and out-of-window time',()=>{const r=evaluateCoverage({trip:{days:[{date:'2027-01-01',id:'d1',start:540,end:1200,activities:[{start:500,duration:100},{start:580,duration:60}]}]}});assert.equal(r.activityMinutes,100);assert.equal(r.days[0].minActivityMinutes,180);assert.deepEqual(r.undercoveredDates,['2027-01-01'])});
test('short days use proportionate targets instead of full-day minimum',()=>{const r=evaluateCoverage({trip:{days:[{date:'2027-01-01',id:'d1',start:540,end:660,activities:[{start:540,duration:45}]}]}});assert.equal(r.days[0].minActivities,1);assert.equal(r.days[0].minActivityMinutes,36);assert.deepEqual(r.undercoveredDates,[])});
