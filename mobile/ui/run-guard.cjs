// One account action at a time, and none while offline: start() is called only after both
// checks, so a blocked or overlapping tap sends no request (#422 review).
async function perform(start, done, onError, release) {
  try {
    const result = await start();
    await done(result);
  } catch (e) {
    onError(e);
  } finally {
    release();
  }
}
function createRunner() {
  let running = false;
  return function run({offline, onBlocked, onBusy, onError}, start, done) {
    if (offline) {
      onBlocked();
      return false;
    }
    if (running) return false;
    running = true;
    onBusy(true);
    perform(start, done, onError, () => {
      running = false;
      onBusy(false);
    }).catch(onError); // perform handles its own errors; this keeps the promise handled
    return true;
  };
}
module.exports = {createRunner};
