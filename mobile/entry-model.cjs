// How the app starts (#306). The build decides, never the traveler:
// - traveler: EXPO_PUBLIC_RIHLA_APP_MODE=traveler and EXPO_PUBLIC_RIHLA_API_BASE set at build time.
//   No server choice, no development token, no legacy screens or synthetic preview.
// - operator-review: isolated read-only local web build for #800; never a traveler shell.
// - dev (the default, so existing device-test builds keep working): the connection screen and
//   legacy tools, and after the first connection the new shell opens directly on the next launch.
const {normalizeEndpoint} = require('./dev-connection.cjs');

function resolveAppMode({mode, apiBase} = {}) {
  if (mode === 'operator-review') return {mode: 'operator-review'};
  if (mode !== 'traveler') return {mode: 'dev'};
  if (typeof apiBase !== 'string' || !/^https:\/\/[^/\s?#@]+$/.test(apiBase.trim()))
    return {mode: 'traveler', base: null, problem: 'هذه النسخة غير مهيأة للاتصال بخادم رِحلة.'};
  return {mode: 'traveler', base: apiBase.trim()};
}

// The development connection remembered on the device: server and token only.
function readRemembered(text) {
  if (typeof text !== 'string' || text === '') return null;
  try {
    const v = JSON.parse(text);
    if (!v || typeof v.base !== 'string' || typeof v.token !== 'string' || v.token === '') return null;
    const endpoint = normalizeEndpoint(v.base);
    return {...endpoint, token: v.token};
  } catch {
    return null;
  }
}

function rememberText({base, token}) {
  return JSON.stringify({base, token});
}

module.exports = {resolveAppMode, readRemembered, rememberText};

