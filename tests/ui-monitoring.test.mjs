// #379: error monitoring policy for the traveler app. Synthetic events only; nothing is sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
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

test('Sentry options: errors only — no PII, replay, screenshots, breadcrumbs, sessions, tracing or native crash path', () => {
  const o = mp.sentryOptions(ok, () => ({active: true, component: 'app-shell'}));
  for (const k of ['enableNative', 'enableNativeCrashHandling', 'sendDefaultPii', 'attachScreenshot', 'attachViewHierarchy', 'attachThreads', 'enableAutoSessionTracking', 'sendClientReports', 'enableCaptureFailedRequests', 'enableAutoPerformanceTracing', 'enableUserInteractionTracing', 'enableAppStartTracking', 'enableNativeFramesTracking', 'enableStallTracking', 'enableWatchdogTerminationTracking', 'enableLogs']) {
    assert.equal(o[k], false, k);
  }
  for (const k of ['maxBreadcrumbs', 'tracesSampleRate', 'replaysSessionSampleRate', 'replaysOnErrorSampleRate']) assert.equal(o[k], 0, k);
  assert.equal(o.beforeBreadcrumb({message: 'x'}), null);
  assert.equal(o.beforeSendTransaction({}), null);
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
    {filename: 'index.bundle', function: 'render', lineno: 10, colno: 4, in_app: true},
    {filename: 'main.jsbundle', function: '?', lineno: 2, colno: undefined, in_app: false},
  ]);
  const coded = raw();
  coded.exception.values[0].value = 'SESSION_NOT_LIVE';
  assert.equal(opts.beforeSend(coded).exception.values[0].value, 'SESSION_NOT_LIVE', 'a code-like message stays useful');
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
  assert.doesNotMatch(bridge, /captureMessage|setUser|addBreadcrumb|setContext|setExtra/);
  for (const f of ['mobile/app.json', 'mobile/package.json', 'mobile/ui/monitoring.js', 'mobile/ui/monitoring-policy.cjs']) {
    assert.doesNotMatch(read(f), /sntrys_|SENTRY_AUTH_TOKEN|ingest\.us\.sentry\.io\/\d/, `${f}: no token or DSN in the repository`);
  }
});

test('through the real Sentry core pipeline, the sent envelope carries none of the synthetic personal data', async () => {
  const core = createRequire(new URL('../mobile/package.json', import.meta.url))('@sentry/core');
  const sent = [];
  const transport = opts => core.createTransport(opts, async req => {
    sent.push(typeof req.body === 'string' ? req.body : new TextDecoder().decode(req.body));
    return {statusCode: 200};
  });
  const options = mp.sentryOptions(ok, () => ({active: true, component: 'app-shell'}));
  const client = new core.ServerRuntimeClient({...options, transport, stackParser: core.createStackParser(), integrations: [], platform: 'javascript', runtime: {name: 'node', version: process.version}});
  const scope = new core.Scope();
  scope.setClient(client);
  scope.setUser({email: 'm.traveler@example.com'});
  scope.setTag('booking', 'SYNTHETIC-PNR-77');
  scope.addBreadcrumb({message: 'typed فندق السلطان'});
  client.init();
  const e = Object.assign(new TypeError('Cannot read x of SYNTHETIC-PNR-77 for m.traveler@example.com'), {stack: 'TypeError: x\n    at render (file:///Users/mohammed/app/index.bundle:10:4)'});
  client.captureException(e, {captureContext: {extra: {token: 'rihla-fixture-SECRET'}}}, scope);
  await client.flush(2000);
  assert.equal(sent.length, 1, 'exactly one envelope');
  for (const p of PII) assert.ok(!sent[0].includes(p), `envelope leaked ${p}`);
  const item = JSON.parse(sent[0].split('\n')[2]);
  assert.deepEqual(item.tags, {component: 'app-shell'});
  assert.equal(item.exception.values[0].value, '[redacted]');
  assert.equal(item.user, undefined);
  assert.equal(item.breadcrumbs, undefined);
});
