// Offline response comparison. Coordinates are always [longitude, latitude].
const OSRM_PRECISION = 5;
const VALHALLA_PRECISION = 6;
const positive = value => Number.isFinite(value) && value >= 0;
const near = (a, b, tolerance) => a.every((value, index) => Math.abs(value - b[index]) <= tolerance);

function readDelta(encoded, cursor) {
  let value = 0;
  let multiplier = 1;
  for (let count = 0; count < 6 && cursor.offset < encoded.length; count++) {
    const chunk = encoded.codePointAt(cursor.offset++) - 63;
    if (chunk < 0 || chunk > 63) break;
    value += (chunk % 32) * multiplier;
    if (chunk < 32) return value % 2 ? -(value + 1) / 2 : value / 2;
    multiplier *= 32;
  }
  throw new Error('Invalid polyline delta');
}

export function decodePolyline(encoded, digits) {
  if (typeof encoded !== 'string' || !encoded.length || ![5, 6].includes(digits)) {
    throw new Error('Missing route geometry');
  }
  const cursor = {offset: 0};
  const scale = 10 ** digits;
  let latitude = 0;
  let longitude = 0;
  const points = [];
  while (cursor.offset < encoded.length) {
    latitude += readDelta(encoded, cursor);
    longitude += readDelta(encoded, cursor);
    if (Math.abs(latitude) > 90 * scale || Math.abs(longitude) > 180 * scale) {
      throw new Error('Route point is out of bounds');
    }
    points.push([longitude / scale, latitude / scale]);
  }
  if (points.length < 2) throw new Error('Too few route points');
  return points;
}

function osrmRoute(body) {
  const route = body?.routes?.[0];
  if (body?.code !== 'Ok' || !route) throw new Error('No OSRM route');
  return {seconds: route.duration, meters: route.distance, points: decodePolyline(route.geometry, OSRM_PRECISION)};
}

function valhallaPoints(legs) {
  if (!Array.isArray(legs) || !legs.length) throw new Error('No Valhalla legs');
  const points = [];
  for (const leg of legs) {
    const part = decodePolyline(leg.shape, VALHALLA_PRECISION);
    if (points.length && !near(points.at(-1), part[0], 0.000001)) throw new Error('Discontinuous route legs');
    points.push(...(points.length ? part.slice(1) : part));
  }
  return points;
}

function valhallaRoute(body) {
  const trip = body?.trip;
  if (trip?.status !== 0 || trip.units !== 'kilometers') throw new Error('No metric Valhalla route');
  return {seconds: trip.summary?.time, meters: trip.summary?.length * 1000, points: valhallaPoints(trip.legs)};
}

const adapters = {osrm: osrmRoute, valhalla: valhallaRoute};

function measure(provider, datum, request) {
  if (datum?.status !== 'ok') {
    return {provider, status: 'unavailable', reason: datum?.status ?? 'no_sample'};
  }
  if (datum.mode !== request.mode) return {provider, status: 'unavailable', reason: 'mode_mismatch'};
  if (!isTimestamp(datum.recordedAt)) return {provider, status: 'unavailable', reason: 'invalid_snapshot_time'};
  try {
    const route = adapters[provider](datum.body);
    const tolerance = request.endpointToleranceDegrees;
    if (!positive(route.seconds) || !positive(route.meters)) throw new Error('Invalid route metrics');
    if (!near(route.points[0], request.origin, tolerance) ||
        !near(route.points.at(-1), request.destination, tolerance)) throw new Error('Wrong route endpoints');
    return {provider, status: 'estimated', mode: request.mode, recordedAt: datum.recordedAt, ...route};
  } catch (error) {
    return {provider, status: 'unavailable', reason: error.message};
  }
}

function isTimestamp(value) {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function isPoint(point) {
  return Array.isArray(point) && point.length === 2 && point.every(value => Number.isFinite(value)) &&
    Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90;
}

export function compareRoute(request, captures) {
  if (!isPoint(request.origin) || !isPoint(request.destination) || !positive(request.endpointToleranceDegrees)) {
    throw new Error('Invalid comparison endpoints or tolerance');
  }
  const results = Object.keys(adapters).map(provider => measure(provider, captures[provider], request));
  const [first, second] = results;
  const comparable = results.every(result => result.status === 'estimated');
  return {
    caseId: request.id, sampleKind: 'synthetic', results,
    differences: comparable ? {seconds: second.seconds - first.seconds, meters: second.meters - first.meters} : null,
    estimatesAvailable: results.filter(result => result.status === 'estimated').length,
  };
}
