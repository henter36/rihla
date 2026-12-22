// «ابدأ من أي شيء» screen (#583): opens before the existing form, sends nothing for a flexible plan,
// and hands a dated request over with its values. Static checks on the source; behavior is in the
// request-model tests and the web acceptance (scripts/new-trip-web-acceptance.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const screen = readFileSync(new URL('../mobile/ui/screens/TripStart.js', import.meta.url), 'utf8');
const shell = readFileSync(new URL('../mobile/ui/AppShell.js', import.meta.url), 'utf8');

test('«رحلة جديدة» opens the start screen; a booking or a dated resume keeps the existing form', () => {
  assert.match(shell, /if\(newTrip&&\(!source\.operatorPilot\|\|source\.calibrationLabel\)&&!newTrip\.initial&&\(!newTrip\.resume\|\|flexResume\)\)return <ScreenBoundary.*?><TripStart /);
  assert.match(shell, /onDated=\{initial=>setNewTrip\(\{initial\}\)\}/);
  assert.match(shell, /account=\{tr\.accountFromPrefs\(data\.preferences\)\}/);
});

test('the start screen never calls the server; a flexible plan says nothing was sent', () => {
  assert.doesNotMatch(screen, /api\.|source\.|fetch\(/);
  assert.match(screen, /لم يُرسل شيء/);
  assert.match(screen, /reason==='flexible'/);
});

test('the earliest departure is tomorrow, as the generation requires', () => {
  assert.match(screen, /min=\{tomorrow\(\)\}/);
  assert.doesNotMatch(screen, /min=\{pm\.localToday\(\)\}/);
});

test('errors appear after a send attempt, not on an empty form', () => {
  assert.match(screen, /\{tried&&check\.errors\.map/);
});
