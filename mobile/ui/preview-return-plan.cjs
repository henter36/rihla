// Preview of «خطة العودة» (#383, proposed): returns the synthetic contract examples, never saves.
// No flight is known until the traveler types one; «مدينتي» gives the ground return.
const READY = require('../../contracts/examples/proposed/return-plan-preview.json');
const NEEDS = require('../../contracts/examples/proposed/return-plan-needs-departure.json');
const GROUND = require('../../contracts/examples/proposed/return-plan-ground.json');
const clone = x => JSON.parse(JSON.stringify(x));
const fail = (status, message) => Object.assign(new Error(message), {status});
const shift = (iso, minutes) => {
  const ms = Date.parse(iso) + minutes * 60000, off = iso.slice(-6);
  const sign = off[0] === '-' ? -1 : 1, offMin = sign * (Number(off.slice(1, 3)) * 60 + Number(off.slice(4, 6)));
  return new Date(ms + offMin * 60000).toISOString().slice(0, 19) + off;
};

// Moves every time that follows a buffer by the change in that buffer.
function moveBy(out, delta, airportToo) {
  out.leaveAt = shift(out.leaveAt, -delta);
  if (airportToo) out.recommendedAirportArrivalAt = shift(out.recommendedAirportArrivalAt, -delta);
  out.options = out.options.map(o => ({...o, leaveAt: shift(o.leaveAt, -delta), estimatedArrivalAt: shift(o.estimatedArrivalAt, -delta)}));
}
function applyRoute(out, body) {
  const route = out.buffers.find(b => b.kind === 'route');
  if (!Number.isInteger(body.routeBufferMinutes) || !route) return;
  const delta = body.routeBufferMinutes - route.minutes;
  route.minutes = body.routeBufferMinutes;
  moveBy(out, delta, false);
}
function applyAirport(out, body) {
  const airport = out.buffers.find(b => b.kind === 'airport');
  if (!body.requestedAirportArrivalAt || !airport || !out.flight.departureAt) return;
  const minutes = Math.round((Date.parse(out.flight.departureAt) - Date.parse(body.requestedAirportArrivalAt)) / 60000);
  if (minutes < 0) throw fail(400, 'وقت الوصول بعد الإقلاع');
  const delta = minutes - airport.minutes;
  airport.minutes = minutes;
  moveBy(out, delta, true);
}
function estimate(body) {
  const out = clone(READY);
  if (body.manualDeparture) {
    // Every estimate time follows the typed departure, so the example never shows another date.
    const delta = Math.round((Date.parse(body.manualDeparture.departureAt) - Date.parse(out.flight.departureAt)) / 60000);
    moveBy(out, -delta, true);
    out.options = out.options.map(o => ({...o, retrievedAt: new Date().toISOString().slice(0, 19) + 'Z'}));
    out.flight = {...out.flight, bookingItemId: null, segmentId: null, airport: body.manualDeparture.airport, departureAt: body.manualDeparture.departureAt, zone: body.manualDeparture.zone, evidence: 'traveler_reported'};
    out.destination = {...out.destination, source: 'traveler_reported_flight'};
  }
  applyRoute(out, body);
  applyAirport(out, body);
  return out;
}

function createReturnPlanPreview(getModel) {
  return function preview(body) {
    const model = getModel();
    if (!Number.isInteger(body?.baseRevision)) throw fail(400, 'بيانات غير صالحة');
    if (body.baseRevision !== model.revision) throw fail(409, 'تغيرت مراجعة الرحلة');
    let out = clone(NEEDS);
    if (body.destination?.kind === 'home_base') out = clone(GROUND);
    else if (body.manualDeparture || body.bookingItemId) out = estimate(body);
    return {...out, tripId: 'trip-ist', baseRevision: model.revision};
  };
}

module.exports = {createReturnPlanPreview};
