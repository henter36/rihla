// The shell's start (#411): «رحلاتي» needs the trip list only. Everything else — the actions,
// «الآن», preferences, the booking inbox and booking requests — loads beside it, and a section
// that fails is reported on its own tab instead of blocking the app.

const LABEL = {
  actions: 'ما ينقص الرحلة',
  requests: 'طلبات الحجز',
  now: 'شاشة «الآن»',
  preferences: 'تفضيلات السفر',
  inbox: 'الحجوزات الواردة',
  flexible: 'الخطط المرنة',
};
const TAB = {actions: 'trips', requests: 'trips', now: 'now', preferences: 'account', inbox: 'account', flexible: 'trips'};

// Not shipped on this server (proposed routes) or refused by the device-test server: absent, not an error.
function isAbsent(e) {
  return e?.status === 404 || e?.status === 405 || e?.code === 'FIXTURE_OPERATION_BLOCKED';
}

// fetchers: {key: () => Promise | null}. A null fetcher means «not asked» (no focus trip).
// Returns every value (null when absent, not asked or failed) and the keys that failed.
async function loadOptional(fetchers) {
  const keys = Object.keys(fetchers);
  const settled = await Promise.all(keys.map(k => {
    const run = fetchers[k];
    if (!run) return {value: null};
    return Promise.resolve().then(run).then(value => ({value}), error => ({error}));
  }));
  const values = {};
  const unavailable = [];
  keys.forEach((k, i) => {
    const r = settled[i];
    values[k] = r.error ? null : (r.value ?? null);
    if (r.error && !isAbsent(r.error)) unavailable.push(k);
  });
  return {values, unavailable};
}

// One line for the tab the traveler is on, or null when nothing on it failed.
function unavailableNote(unavailable, tab) {
  const names = (unavailable ?? []).filter(k => TAB[k] === tab).map(k => LABEL[k]);
  if (!names.length) return null;
  return `تعذر تحميل ${names.join(' و')}. بقية التطبيق يعمل؛ أعد المحاولة.`;
}

module.exports = {isAbsent, loadOptional, unavailableNote, LABEL, TAB};
