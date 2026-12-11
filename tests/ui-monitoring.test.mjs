// #379: error monitoring policy for the traveler app. Synthetic events only; nothing is sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const mp = require('../mobile/ui/monitoring-policy.cjs');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const KEY = 'a'.repeat(32);
const DSN = `https://${KEY}@o123.ingest.us.sentry.io/${mp.PROJECT_ID}`;
const ok = {dsn: DSN, environment: 'test', release: 'rihla-mobile@1.0.0'};

test('monitoring starts only with the rihla-mobile US DSN, a test or development environment and a release', () => {
  assert.deepEqual(mp.monitoringConfig(ok), ok);
  assert.equal(mp.monitoringConfig({}), null, 'no DSN in the build: off');
  assert.equal(mp.monitoringConfig({...ok, dsn: DSN.replace('.us.', '.de.')}), null, 'another region');
  assert.equal(mp.monitoringConfig({...ok, dsn: DSN.replace('.us.sentry', '.sentry')}), null, 'unspecified region');
  assert.equal(mp.monitoringConfig({...ok, dsn: DSN.replace(mp.PROJECT_ID, '4512562368413696')}), null, 'the admin project');
  assert.equal(mp.monitoringConfig({...ok, dsn: DSN + '?x=1'}), null);
  assert.equal(mp.monitoringConfig({...ok, environment: 'production'}), null, 'no real traveler data before #19/#30');
  assert.equal(mp.monitoringConfig({...ok, release: 'any'}), null);
});

test('Sentry options: errors only — no PII, breadcrumbs, client reports, logs, tracing or integrations', () => {
  const o = mp.sentryOptions(ok, () => ({active: true, component: 'app-shell'}));
  for (const k of ['sendDefaultPii', 'sendClientReports', 'enableLogs']) assert.equal(o[k], false, k);
  assert.equal(o.maxBreadcrumbs, 0);
  assert.ok(!('tracesSampleRate' in o) && !('tracesSampler' in o), 'tracing stays off');
  assert.deepEqual(o.integrations, []);
  assert.equal(o.beforeBreadcrumb({message: 'x'}), null);
  assert.deepEqual([o.dsn, o.environment, o.release], [DSN, 'test', 'rihla-mobile@1.0.0']);
});

// Everything a crash could drag along: typed text, server replies, tokens, booking and identity.
const PII = ['m.traveler@example.com', 'rihla-fixture-SECRET', 'Bearer abc', 'SYNTHETIC-PNR-77', 'فندق السلطان', '+966500000000', '/Users/mohammed/', 'trip-42', '41.0082'];
const raw = () => ({
  event_id: 'b'.repeat(32),
  timestamp: 1765260000,
  level: 'fatal',
  message: 'm.traveler@example.com',
  user: {id: 'u1', email: 'm.traveler@example.com', ip_address: '{{auto}}'},
  request: {url: 'https://api/trips/trip-42?token=rihla-fixture-SECRET', headers: {Authorization: 'Bearer abc'}},
  breadcrumbs: [{message: 'typed فندق السلطان'}],
  extra: {booking: 'SYNTHETIC-PNR-77'},
  tags: {phone: '+966500000000'},
  fingerprint: ['trip-42'],
  contexts: {os: {name: 'iOS', version: '26.1'}, device: {name: "Mohammed's iPhone"}, geo: {lat: '41.0082'}},
  sdk: {name: 'sentry.javascript.react-native', version: '8.28.1'},
  exception: {values: [{
    type: 'TypeError',
    value: "Cannot read 'x' of SYNTHETIC-PNR-77 for m.traveler@example.com",
    mechanism: {type: 'onerror', handled: false, data: {extra: 'rihla-fixture-SECRET'}},
    stacktrace: {frames: [
      {filename: 'file:///Users/mohammed/app/index.bundle?token=rihla-fixture-SECRET', function: 'render', lineno: 10, colno: 4, in_app: true, vars: {email: 'm.traveler@example.com'}, context_line: 'فندق السلطان'},
      {filename: 'app:///main.jsbundle', function: 'eval code with فندق السلطان', lineno: 2},
    ]},
  }]},
});

test('an error event keeps only type, code, stack positions, release, environment and component', () => {
  const opts = mp.sentryOptions(ok, () => ({active: true, component: 'app-shell'}));
  const out = opts.beforeSend(raw());
  const text = JSON.stringify(out);
  for (const p of PII) assert.ok(!text.includes(p), `leaked ${p}`);
  assert.deepEqual(Object.keys(out).sort((a, b) => a.localeCompare(b)), ['contexts', 'environment', 'event_id', 'exception', 'level', 'platform', 'release', 'sdk', 'tags', 'timestamp']);
  assert.deepEqual(out.tags, {component: 'app-shell'});
  assert.deepEqual([out.release, out.environment, out.level], ['rihla-mobile@1.0.0', 'test', 'fatal']);
  assert.deepEqual(out.contexts, {os: {name: 'iOS', version: '26.1'}});
  const [v] = out.exception.values;
  assert.deepEqual([v.type, v.value, v.mechanism], ['TypeError', '[redacted]', {type: 'onerror', handled: false}]);
  assert.deepEqual(v.stacktrace.frames, [
    {filename: 'index.bundle', function: '?', lineno: 10, colno: 4, in_app: true},
    {filename: 'main.jsbundle', function: '?', lineno: 2, colno: undefined, in_app: false},
  ]);
  const coded = raw();
  coded.exception.values[0].value = 'GENERATION_EDIT_STALE';
  assert.equal(opts.beforeSend(coded).exception.values[0].value, 'GENERATION_EDIT_STALE', 'a code the app handles stays useful');
});

test('nothing is sent outside an active shell, or for non-error events', () => {
  let active = true;
  const opts = mp.sentryOptions(ok, () => ({active, component: 'app-shell'}));
  assert.equal(opts.beforeSend({message: 'hello'}), null, 'messages and logs are not errors');
  assert.equal(opts.beforeSend({exception: {values: []}}), null);
  active = false;
  assert.equal(opts.beforeSend(raw()), null, 'after leaving the shell (legacy screens, preview)');
  assert.equal(mp.sanitizeEvent(raw(), {active: true, component: 'Bad Component!'}).tags.component, 'unknown');
});

test('wiring: only the server shell starts monitoring; preview and legacy screens never do; failures stay contained', () => {
  const app = read('mobile/App.js');
  assert.deepEqual(app.match(/<MonitoringScope[^>]*>/g), ['<MonitoringScope component="app-shell"/>'], 'one place only');
  assert.match(app, /if\(shell\)return <FixtureContext\.Provider value=\{fixture\}><MonitoringScope component="app-shell"\/><AppShell source=\{shell\.source\}/, 'the shell on a server');
  assert.doesNotMatch(/if\(preview\)return [^\n;]*;/.exec(app)[0], /Monitoring/, 'preview data is never monitored');
  assert.doesNotMatch(app, /Sentry|startMonitoring/, 'legacy screens never start or call monitoring');
  assert.doesNotMatch(read('mobile/ui/AppShell.js'), /monitoring|Sentry/);
  const bridge = read('mobile/ui/monitoring.js');
  assert.match(bridge, /process\.env\.EXPO_PUBLIC_SENTRY_DSN/);
  assert.match(bridge, /catch \{\n {4}return \(\) => \{\};/, 'a monitoring failure does not reach the traveler');
  assert.match(bridge, /if \(state\.active\) monitor\.capture\(error, fatal\);\n {4}previous\?\.\(error, fatal\);/, 'React Native\'s own handler still runs');
  assert.match(bridge, /import \* as core from '@sentry\/core';/);
  assert.doesNotMatch(bridge, /captureMessage|setUser|addBreadcrumb|setContext|setExtra|@sentry\/react-native/);
  for (const f of ['mobile/app.json', 'mobile/package.json', 'mobile/ui/monitoring.js', 'mobile/ui/monitoring-policy.cjs']) {
    assert.doesNotMatch(read(f), /sntrys_|SENTRY_AUTH_TOKEN|ingest\.us\.sentry\.io\/\d/, `${f}: no token or DSN in the repository`);
  }
});

const core = createRequire(new URL('../mobile/package.json', import.meta.url))('@sentry/core');
function monitorWith(active = true) {
  const sent = [];
  const send = async (url, init) => {
    sent.push({url, body: init.body});
    return {status: 200};
  };
  const m = mp.createMonitor({core, config: ok, current: () => ({active, component: 'app-shell'}), send});
  return {m, sent};
}

test('the app\'s own client (@sentry/core) sends one envelope to the US project, free of the synthetic personal data', async () => {
  const {m, sent} = monitorWith();
  // The global scope is never consulted: whatever another part of the app set there is not sent.
  core.getGlobalScope().setUser({email: 'm.traveler@example.com'});
  core.getGlobalScope().setTag('booking', 'SYNTHETIC-PNR-77');
  const e = Object.assign(new TypeError('Cannot read x of SYNTHETIC-PNR-77 for m.traveler@example.com'), {
    stack: 'TypeError: x\n    at render (address at file:///Users/mohammed/app/index.bundle?token=rihla-fixture-SECRET:10:4)\ncommit@app:///main.jsbundle:2:9',
  });
  m.capture(e, true);
  await m.client.flush(2000);
  core.getGlobalScope().setUser(null).setTag('booking', undefined);
  assert.equal(sent.length, 1, 'exactly one envelope');
  assert.equal(new URL(sent[0].url).host, 'o123.ingest.us.sentry.io');
  assert.match(sent[0].url, new RegExp(`/api/${mp.PROJECT_ID}/envelope/`));
  const body = String(sent[0].body);
  for (const p of PII) assert.ok(!body.includes(p), `envelope leaked ${p}`);
  const item = JSON.parse(body.split('\n')[2]);
  assert.deepEqual(item.tags, {component: 'app-shell'});
  assert.equal(item.level, 'fatal');
  assert.deepEqual([item.release, item.environment], ['rihla-mobile@1.0.0', 'test']);
  const [v] = item.exception.values;
  assert.deepEqual([v.type, v.value, v.mechanism], ['TypeError', '[redacted]', {type: 'onerror', handled: false}]);
  assert.deepEqual(v.stacktrace.frames.map(f => [f.filename, f.function, f.lineno, f.colno]), [['main.jsbundle', '?', 2, 9], ['index.bundle', '?', 10, 4]]);
  assert.equal(item.user, undefined);
  assert.equal(item.breadcrumbs, undefined);
});

test('the client sends nothing when inactive, and a failing network never throws to the app', async () => {
  const idle = monitorWith(false);
  idle.m.capture(new Error('E'), false);
  await idle.m.client.flush(500);
  assert.equal(idle.sent.length, 0);
  const broken = mp.createMonitor({core, config: ok, current: () => ({active: true, component: 'app-shell'}), send: () => Promise.reject(new Error('offline'))});
  assert.doesNotThrow(() => broken.capture(new Error('E'), false));
  await broken.client.flush(500);
  assert.equal(mp.stackLine('garbage'), undefined);
});

// GPT review of #445: short alphanumeric values look like codes or identifiers; none may pass.
const SHORT = ['ABC123', 'ALI_ALQAHTANI', 'TOKEN_9F3K2LQ8ZX', 'XK7P2Q'];
test('short code-like values (a booking reference, a name, a token) never pass as type, message, mechanism or file', () => {
  const opts = mp.sentryOptions(ok, () => ({active: true, component: 'app-shell'}));
  for (const p of SHORT) {
    const e = raw();
    e.exception.values[0] = {...e.exception.values[0], type: p, value: p, mechanism: {type: p, handled: false},
      stacktrace: {frames: [{filename: `app:///${p}.bundle`, function: p, lineno: 1, colno: 2}, {filename: p, function: p, lineno: 3, colno: 4}]}};
    const text = JSON.stringify(opts.beforeSend(e));
    assert.ok(!text.includes(p), `leaked ${p}`);
  }
  assert.ok(!mp.KNOWN_CODES.has('ABC123') && mp.KNOWN_CODES.size > 0);
});

test('every allowed message is a code the app itself handles', () => {
  const sources = ['mobile/ui', 'mobile'].flatMap(dir => readdirSync(new URL(`../${dir}`, import.meta.url))
    .filter(f => /\.(js|cjs)$/.test(f) && f !== 'monitoring-policy.cjs').map(f => read(`${dir}/${f}`))).join('\n');
  for (const c of mp.KNOWN_CODES) assert.ok(sources.includes(`'${c}'`), `${c} is not used by the app`);
});

test('a message that fakes a stack line cannot put traveler text into the frames', async () => {
  const {m, sent} = monitorWith();
  const e = new Error('x\n    at ALI_ALQAHTANI (index.bundle:1:1)\nABC123@index.bundle:2:2');
  e.stack = `Error: ${e.message}\n    at render (index.bundle:10:4)`;
  m.capture(e, false);
  await m.client.flush(2000);
  assert.equal(sent.length, 1);
  const body = String(sent[0].body);
  for (const p of ['ALI_ALQAHTANI', 'ABC123']) assert.ok(!body.includes(p), `envelope leaked ${p}`);
  const [v] = JSON.parse(body.split('\n')[2]).exception.values;
  assert.ok(v.stacktrace.frames.every(f => f.function === '?'));
});
