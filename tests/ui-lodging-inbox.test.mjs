import {test} from 'node:test';
import assert from 'node:assert/strict';
import {lodgingSnapshots} from './ui-lodging-inbox.mjs';
import mail from '../mobile/ui/mail-model.cjs';
import {assertSchema} from './contract-response-check.mjs';

test('structured hotel receipt reaches the traveler once and a cancellation suppresses the suggestion',async()=>{
  const {confirmed,cancelled}=await lodgingSnapshots();
  assertSchema('BookingInbox',confirmed);
  assertSchema('BookingInbox',cancelled);
  assert.equal(mail.arrivalsView(confirmed).length,1);
  const form=mail.bookingForm(confirmed.items[0],Date.parse('2027-01-01T08:00:00Z'));
  assert.deepEqual([form.destination,form.basePlace,form.startDate,form.days],['Istanbul','Example Hotel','2027-01-15',5]);
  assert.deepEqual(form.fixed,[]);
  assert.equal('consent' in form,false);
  assert.deepEqual(mail.arrivalsView(cancelled),[]);
});
