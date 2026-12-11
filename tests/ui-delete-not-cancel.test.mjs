// #411: «الحذف ليس إلغاءً» — deleting a booked activity never reads as cancelling its booking.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const require = createRequire(import.meta.url);
const em = require('../mobile/ui/edit-model.cjs');

test('booked: contract bookingState, a linked booking, or an imported confirmation', () => {
  assert.equal(em.isBooked({kind: 'activity', bookingState: 'confirmed', bookingId: null}), true);
  assert.equal(em.isBooked({kind: 'activity', bookingState: 'unknown', bookingId: 'b1'}), true);
  assert.equal(em.isBooked({kind: 'booking', status: 'imported_confirmation'}), true);
  for (const s of ['bookable', 'not_required', 'unknown']) assert.equal(em.isBooked({kind: 'activity', bookingState: s, bookingId: null}), false);
  assert.equal(em.isBooked(null), false);
});

test('the notice and the result both say the booking stays with the venue', () => {
  assert.match(em.removalNotice(true), /لا يلغي حجزه/);
  assert.match(em.removalNotice(true), /قائمًا لدى الجهة/);
  assert.equal(em.removalNotice(false), null);
  assert.match(em.removalDone(true, 'x'), /الحجز ما زال قائمًا/);
  assert.equal(em.removalDone(false, 'حُذف النشاط من برنامجك.'), 'حُذف النشاط من برنامجك.');
  assert.doesNotMatch(em.REMOVAL.done + em.REMOVAL.notice, /أُلغي|ألغينا|تم الإلغاء/);
});

test('the shell marks the target and the flow shows the notice before and after', () => {
  const shell = readFileSync(new URL('../mobile/ui/AppShell.js', import.meta.url), 'utf8');
  assert.match(shell, /booked:em\.isBooked\(item\)/);
  const flow = readFileSync(new URL('../mobile/ui/screens/EditFlow.js', import.meta.url), 'utf8');
  assert.match(flow, /kind==='remove'&&activity\.booked&&<Banner text=\{em\.removalNotice\(true\)\}\/>/);
  assert.match(flow, /em\.removalDone\(!!activity\.booked,DONE\.remove\)/);
});
