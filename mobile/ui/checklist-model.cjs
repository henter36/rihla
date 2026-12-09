// «ما يهمّك الآن» (#411): what the traveler ticked on the device, kept per account and per trip
// so it survives closing the app. The contract has no endpoint to record it on the server yet;
// an item the server reports as done stays done whatever the device holds.

function parse(text) {
  if (typeof text !== 'string' || text === '') return {};
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

// The items ticked on this device for one trip: {itemId: true}.
function readChecks(text, tripId) {
  const trip = parse(text)[tripId];
  if (!trip || typeof trip !== 'object' || Array.isArray(trip)) return {};
  const out = {};
  for (const [id, done] of Object.entries(trip)) if (done === true) out[id] = true;
  return out;
}

// The stored text after one tick or untick. Unticking removes the entry, and a trip left with
// nothing ticked is removed, so the file only ever holds what the traveler marked.
function writeCheck(text, tripId, itemId, done) {
  const all = parse(text);
  const trip = {...readChecks(text, tripId)};
  if (done) trip[itemId] = true;
  else delete trip[itemId];
  if (Object.keys(trip).length) all[tripId] = trip;
  else delete all[tripId];
  return JSON.stringify(all);
}

// The view's groups with the device ticks applied; a server «done» is never undone here.
function applyChecks(groups, checks) {
  return (groups ?? []).map(g => ({...g, items: g.items.map(i => ({...i, done: i.done || checks[i.id] === true, fixed: i.done}))}));
}

module.exports = {readChecks, writeCheck, applyChecks};
