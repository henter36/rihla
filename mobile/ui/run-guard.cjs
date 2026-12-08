// One account action at a time, and none while offline: start() is called only after both
// checks, so a blocked or overlapping tap sends no request (#422 review).
function createRunner() {
  let running = false;
  return function run({offline, onBlocked, onBusy, onError}, start, then) {
    if (offline) { onBlocked(); return false; }
    if (running) return false;
    running = true; onBusy(true);
    Promise.resolve().then(start).then(then).catch(onError).finally(() => { running = false; onBusy(false); });
    return true;
  };
}
module.exports = {createRunner};
