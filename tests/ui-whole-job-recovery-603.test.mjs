import test from 'node:test';
import assert from 'node:assert/strict';
import gj from '../mobile/ui/generation-job.cjs';

test('whole journey retains the request for a read instead of ending an uncertain job',()=>{
  for(const status of ['unknown_outcome','unexpected',undefined,'saved']){
    const result=gj.jobOutcome({requestId:'same',status},true);
    assert.equal(result.kind,'verify');
    assert.match(result.text,/استرجع الطلب السابق/);
    assert.doesNotMatch(result.text,/ابدأ من جديد/);
  }
});

test('known whole states and legacy requests keep their existing outcomes',()=>{
  for(const status of ['queued','running','draft_ready','saved','blocked','unavailable']){
    const job={requestId:'same',status,savedTripId:'trip-id'};
    assert.deepEqual(gj.jobOutcome(job,true),gj.jobOutcome(job));
  }
  assert.equal(gj.jobOutcome({status:'unknown_outcome'}).kind,'stop');
});
