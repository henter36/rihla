import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const em = require('../mobile/entry-model.cjs');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('entry: the build picks the mode; operator review is isolated from traveler and development tools', () => {
  assert.deepEqual(em.resolveAppMode({}), {mode: 'dev'});
  assert.deepEqual(em.resolveAppMode({mode:'operator-review',apiBase:'https://remote.example'}),{mode:'operator-review'});
  assert.deepEqual(em.resolveAppMode({mode: 'dev', apiBase: 'https://api.rihla.example'}), {mode: 'dev'});
  assert.deepEqual(em.resolveAppMode({mode: 'traveler', apiBase: 'https://api.rihla.example'}), {mode: 'traveler', base: 'https://api.rihla.example'});
});

test('entry: a traveler build without a valid HTTPS server says so and connects nowhere', () => {
  for (const apiBase of [undefined, '', 'http://api.rihla.example', 'https://api.rihla.example/path', 'https://user@api.rihla.example', 'https://a b'])
    assert.equal(em.resolveAppMode({mode: 'traveler', apiBase}).base, null);
  assert.match(em.resolveAppMode({mode: 'traveler'}).problem, /غير مهيأة/);
});

test('entry: the remembered development connection is read back only when complete and allowed', () => {
  const text = em.rememberText({base: 'http://127.0.0.1:8788', token: 'rihla-fixture-abc'});
  assert.deepEqual(em.readRemembered(text), {base: 'http://127.0.0.1:8788', fixture: true, token: 'rihla-fixture-abc'});
  for (const bad of [null, '', 'not json', '{}', '{"base":"http://127.0.0.1:8788"}', '{"base":"http://127.0.0.1:8788","token":""}',
    '{"base":"https://evil.example","token":"x"}'])
    assert.equal(em.readRemembered(bad), null);
});

test('entry: the traveler build shows no server choice, token, legacy screens or preview', () => {
  const app = read('mobile/App.js');
  assert.match(app, /process\.env\.EXPO_PUBLIC_RIHLA_APP_MODE/);
  assert.match(app, /process\.env\.EXPO_PUBLIC_RIHLA_API_BASE/);
  assert.match(app, /if\(APP_MODE\.mode==='operator-review'\)return <WholePilotReviewSession\/>;/);
  assert.match(app, /if\(APP_MODE\.mode==='traveler'\)return <TravelerEntry config=\{APP_MODE\}\/>;\n return <DevApp\/>;/);
  const traveler = read('mobile/TravelerEntry.js').replace(/^\/\/.*$/gm, '');// code only, not the comments
  assert.doesNotMatch(traveler, /DevSession|createContractMock|TextInput|\btoken\b|8788/);
});

test('entry: a dev build reopens the shell directly, and «خروج» forgets the connection', () => {
  const app = read('mobile/App.js');
  assert.match(app, /useState\(\(\)=>em\.readRemembered\(loadDevSession\(\)\)\)/);
  assert.ok(app.includes("if(fixture){request('/health').then(restore,()=>restore(null))}"));
  assert.match(app, /setShell\(openDevShell\(base,memo,h\)\)/);
  assert.match(app, /if\(shell&&token&&!shell\.source\.operatorPilot&&!shell\.source\.datedFixture\)saveDevSession\(em\.rememberText\(\{base,token\}\)\)/);
  assert.match(app, /onExit=\{\(\)=>\{clearDevSession\(\);if\(shell\.source\.datedFixture\)\{setToken\(''\);setHealth\(null\);setTrips\(\[\]\)\}setShell\(null\)\}\}/);
  assert.match(app, /disconnect=\{\(\)=>\{clearDevSession\(\);setSession\(null\)\}\}/);
  // A stale connection can be left from the shell's error screen as well.
  assert.match(read('mobile/ui/AppShell.js'), /title="غيّر الاتصال" onPress=\{\(\)=>\{tab\?\.clear\(\);store\?\.clear\(\);onExit\(\)\}\}/);
});

