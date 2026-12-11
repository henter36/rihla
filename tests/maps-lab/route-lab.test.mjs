import assert from 'node:assert/strict';
import test from 'node:test';
import {compareRoute, decodePolyline} from './route-lab.mjs';
import {cases, sampleReport} from './run-fixtures.mjs';

test('decodes published Google polyline example with explicit longitude first', () => {
  assert.deepEqual(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5),
    [[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]);
});

test('both response shapes normalize with comparable units on all three cases', () => {
  for (const result of sampleReport().results) {
    assert.equal(result.estimatesAvailable, 2);
    assert.equal(result.differences.seconds, 120);
    assert.ok(Math.abs(result.differences.meters - 50) < 0.000001);
    assert.ok(result.results.every(route => route.points.length === 3));
  }
});

test('one timeout still yields an estimate, and two failures yield no route or delta', () => {
  const {osrmTimeout, allUnavailable} = sampleReport();
  assert.equal(osrmTimeout.estimatesAvailable, 1);
  assert.equal(osrmTimeout.differences, null);
  assert.equal(allUnavailable.estimatesAvailable, 0);
  assert.equal(allUnavailable.differences, null);
  assert.ok(allUnavailable.results.every(row => !Object.hasOwn(row, 'points')));
});

test('wrong endpoints and mode are not counted as estimates', () => {
  const {request, captures} = cases[0];
  const reversed = {...request, origin: request.destination, destination: request.origin};
  assert.equal(compareRoute(reversed, captures).estimatesAvailable, 0);
  assert.equal(compareRoute({...request, mode: 'transit'}, captures).estimatesAvailable, 0);
});

test('missing and truncated geometry cannot produce an estimate', () => {
  const {request, captures} = structuredClone(cases[0]);
  delete captures.osrm.body.routes[0].geometry;
  captures.valhalla.body.trip.legs[0].shape = '_';
  assert.equal(compareRoute(request, captures).estimatesAvailable, 0);
});

test('comparison never modifies the case or captured responses', () => {
  const read = structuredClone(cases[0]);
  const before = structuredClone(read);
  compareRoute(read.request, read.captures);
  assert.deepEqual(read, before);
});

test('a capture without a valid timestamp is excluded from comparison', () => {
  const {request, captures} = structuredClone(cases[0]);
  captures.osrm.recordedAt = 'invalid';
  const result = compareRoute(request, captures);
  assert.equal(result.estimatesAvailable, 1);
  assert.equal(result.results[0].reason, 'invalid_snapshot_time');
  assert.equal(result.differences, null);
});

test('invalid coordinates are rejected without consulting synthetic providers', () => {
  const {request, captures} = cases[0];
  assert.throws(() => compareRoute({...request, destination: [190, 40]}, captures), /Invalid comparison endpoints/);
});

test('Valhalla geometry with discontinuous legs cannot produce an estimate', () => {
  const {request, captures} = structuredClone(cases[0]);
  const legs = captures.valhalla.body.trip.legs;
  legs.push({...legs[0]});
  const result = compareRoute(request, captures);
  assert.equal(result.estimatesAvailable, 1);
  assert.equal(result.results[1].reason, 'Discontinuous route legs');
});
