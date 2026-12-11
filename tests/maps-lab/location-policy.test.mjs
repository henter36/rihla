import assert from 'node:assert/strict';
import test from 'node:test';
import policy from '../../mobile/location-policy.cjs';

const now = Date.parse('2026-12-11T10:00:00Z');
const point = {latitude: 24.654321, longitude: 46.712345};

test('existing location policy allows approximate nearby input but rejects it for replanning', () => {
  const fix = {point, accuracyMeters: 90, capturedAt: new Date(now).toISOString()};
  assert.deepEqual(policy.nearbyOrigin(fix, now).point, {latitude: 24.654, longitude: 46.712});
  assert.throws(() => policy.activeOrigin(fix, now), {code: 'LOCATION_APPROXIMATE'});
});

test('existing location policy rejects stale GPS and does not read coordinates after denial', async () => {
  const fix = {point, accuracyMeters: 10, capturedAt: new Date(now - policy.MAX_AGE - 1).toISOString()};
  assert.throws(() => policy.activeOrigin(fix, now), {code: 'LOCATION_STALE'});
  const read = policy.createLocationReader({
    hasServicesEnabledAsync: async () => true,
    getForegroundPermissionsAsync: async () => ({status: 'denied', canAskAgain: false}),
    getCurrentPositionAsync: async () => assert.fail('GPS accessed after denial'),
  });
  await assert.rejects(read('active'), {code: 'LOCATION_DENIED'});
});
