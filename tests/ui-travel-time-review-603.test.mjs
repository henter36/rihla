import test from 'node:test';
import assert from 'node:assert/strict';
import {calibrationOutcome} from '../mobile/ui/calibration-outcome.cjs';
import {travelTimeReview} from '../mobile/ui/travel-time-review.cjs';

function sample(zone,arrival,departure){
 return {input:{planning:{zone},startDate:arrival[0].slice(0,10),endDate:departure[0].slice(0,10)},
  scenario:{arrival:{earliest:arrival[0],latest:arrival.at(-1)},departure:{earliest:departure[0],latest:departure.at(-1)}}};
}
const cape=sample('Africa/Johannesburg',['2027-02-15T12:00:00+02:00'],['2027-02-20T18:00:00+02:00']);
const paris=sample('Europe/Paris',['2027-02-02T12:00:00+01:00','2027-02-02T14:00:00+01:00'],
 ['2027-02-06T16:00:00+01:00','2027-02-06T18:00:00+01:00']);
const tokyo=sample('Asia/Tokyo',['2027-03-18T17:00:00+09:00'],['2027-03-24T23:30:00+09:00']);
const arrival={kind:'arrival',at:'2027-02-15T10:05:00.000Z'};
function job(entries,extra={}){
 return {status:'unavailable',review:{reason:'needs_review',days:[],travelTimeConflicts:entries,...extra}};
}
test('Cape Town shows both local times without a raw timestamp or diagnostic',()=>{
 const outcome=calibrationOutcome(job([arrival]),cape);
 assert.match(outcome.question,/الوصول المقترح.*15 فبراير.*12:05.*المطلوب.*12:00/);
 assert.doesNotMatch(outcome.question,/T10|تعذّر|arrival|مدريد/);
 assert.equal(outcome.reviewText,null);
});
test('Paris keeps inclusive windows, independent directions and other review reasons',()=>{
 for(const hour of ['11','13']){
  const matches=[{kind:'arrival',at:'2027-02-02T'+hour+':00:00.000Z'}];
  assert.deepEqual(travelTimeReview(job(matches).review,paris),[]);
 }
 const both=[{kind:'arrival',at:'2027-02-02T13:05:00.000Z'},{kind:'departure',at:'2027-02-06T14:55:00.000Z'}];
 const {question}=calibrationOutcome(job(both,{reason:'fixed_changed',transportOrder:true}),paris);
 assert.match(question,/الموعد المحمي.*14:05.*12:00.*14:00.*15:55.*16:00.*18:00.*ترتيب النقل/);
 assert.match(calibrationOutcome(job(both,{reason:'missing_leg'}),paris).question,/انتقال بين محطتين/);
});
test('Tokyo distinguishes a late departure on the next day from the return arrival',()=>{
 const departure={kind:'departure',at:'2027-03-24T15:05:00.000Z'};
 assert.match(calibrationOutcome(job([departure]),tokyo).question,/المغادرة.*25 مارس.*00:05.*24 مارس.*23:30/);
});
test('unknowns, duplicates, invalid dates, missing evidence and unrelated cases stay generic',()=>{
 for(const entries of [null,[],[null],[arrival,arrival],[{kind:'other',at:arrival.at}],
  [{kind:'arrival',at:'2027-02-30T10:05:00.000Z'}],[{kind:'arrival',at:'secret'}],[{kind:'arrival',at:null}]]){
  assert.equal(calibrationOutcome(job(entries),cape).question,'تعذّر التحقق من اكتمال البرنامج.');
 }
 assert.deepEqual(travelTimeReview(job([arrival]).review),[]);
 assert.deepEqual(travelTimeReview(job([arrival]).review,{...cape,input:{planning:{zone:'bad-zone'}}}),[]);
 assert.equal(calibrationOutcome({...job([arrival]),status:'draft_ready'},cape),null);
});
