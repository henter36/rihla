import test from 'node:test';
import assert from 'node:assert/strict';
import refresh from '../mobile/ui/booking-refresh.cjs';
import mail from '../mobile/ui/mail-model.cjs';
import guard from '../mobile/ui/run-guard.cjs';

const {withBookingRefresh} = refresh;
const conflict = Object.assign(new Error('stale'), {status:409});

test('a stale review is discarded before reloading without a second write or success callback', async () => {
  const actions = [];
  const run = guard.createRunner();
  const read = Promise.withResolvers();
  const done = Promise.withResolvers();
  const options = {
    onBusy:busy => { if (!busy) done.resolve(); },
    onError:error => actions.push(error),
  };
  const start = () => withBookingRefresh(
    async () => { actions.push('confirm'); throw conflict; },
    () => actions.push('close'),
    () => { actions.push('reload'); return read.promise; },
  );
  const success = () => actions.push('linked');
  assert.equal(run(options, start, success), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(actions, ['confirm','close','reload']);
  assert.equal(run(options, start, success), false);
  read.resolve();
  await done.promise;
  assert.deepEqual(actions, ['confirm','close','reload',conflict]);
  assert.doesNotMatch(mail.mailError(conflict), /حدّثنا/);
});

test('a refresh error leaves the stale review closed and does not retry confirmation', async () => {
  const actions = [];
  const offline = new Error('offline');
  await assert.rejects(withBookingRefresh(
    () => { actions.push('confirm'); throw conflict; },
    () => actions.push('close'),
    async () => { actions.push('reload'); throw offline; },
  ), offline);
  assert.deepEqual(actions, ['confirm','close','reload']);
});

test('successful requests and non-conflict errors do not trigger conflict recovery', async () => {
  const unexpected = () => assert.fail('unexpected conflict recovery');
  const result = {status:'linked'};
  assert.equal(await withBookingRefresh(async () => result, unexpected, unexpected), result);
  for (const status of [404, 405, 503]) {
    const error = Object.assign(new Error('unavailable'), {status});
    await assert.rejects(withBookingRefresh(async () => { throw error; }, unexpected, unexpected), error);
  }
});
