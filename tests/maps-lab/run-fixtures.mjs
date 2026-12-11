import {pathToFileURL} from 'node:url';
import {compareRoute} from './route-lab.mjs';

const recordedAt = '2026-12-11T10:00:00.000Z';

function encode(points, precision) {
  const scale = 10 ** precision;
  let previous = [0, 0];
  let encoded = '';
  for (const [longitude, latitude] of points) {
    const current = [Math.round(latitude * scale), Math.round(longitude * scale)];
    for (const [index, value] of current.entries()) {
      const delta = value - previous[index];
      let number = delta < 0 ? -2 * delta - 1 : 2 * delta;
      while (number >= 32) {
        encoded += String.fromCodePoint(95 + number % 32);
        number = Math.floor(number / 32);
      }
      encoded += String.fromCodePoint(63 + number);
    }
    previous = current;
  }
  return encoded;
}

function fixture(id, mode, points, seconds, meters) {
  const request = {id, mode, origin: points[0], destination: points.at(-1), endpointToleranceDegrees: 0.00001};
  const osrm = {status: 'ok', mode, recordedAt, body: {code: 'Ok', routes: [
    {duration: seconds, distance: meters, geometry: encode(points, 5)},
  ]}};
  const valhalla = {status: 'ok', mode, recordedAt, body: {trip: {status: 0, units: 'kilometers',
    summary: {time: seconds + 120, length: (meters + 50) / 1000},
    legs: [{shape: encode(points, 6)}],
  }}};
  return {request, captures: {osrm, valhalla}};
}

// Synthetic points near the named areas, with synthetic geometry and durations.
export const cases = [
  fixture('madrid', 'walk', [[-3.7, 40.42], [-3.695, 40.42], [-3.69, 40.425]], 900, 1200),
  fixture('andalusia', 'car', [[-5.98, 37.39], [-4.78, 37.88], [-3.6, 37.18]], 14400, 340000),
  fixture('riyadh-diriyah', 'car', [[46.70, 24.65], [46.62, 24.68], [46.575, 24.735]], 1500, 19000),
];

export function sampleReport() {
  const results = cases.map(({request, captures}) => compareRoute(request, captures));
  const {request, captures} = cases[0];
  return {
    results,
    osrmTimeout: compareRoute(request, {...captures, osrm: {status: 'timeout'}}),
    allUnavailable: compareRoute(request, {osrm: {status: 'timeout'}, valhalla: {status: 'unavailable'}}),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(sampleReport(), null, 2));
}
