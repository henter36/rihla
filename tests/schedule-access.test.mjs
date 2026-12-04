import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeSchedule, SUPPORT_MAX_DURATION_MS } from '../server/schedule-access.mjs';

const now = 100000;
const trip = { id: 'trip_A', ownerId: 'traveler_A', secret: 'not-for-audit' };
const owner = { id: 'traveler_A', roles: ['traveler'] };
const staff = { id: 'staff_A', roles: ['support', 'library'] };
const grant = { id: 'case_A', status: 'active', staffId: staff.id, tripId: trip.id,
  ownerId: owner.id, basis: 'traveler_request', grantedBy: owner.id, issuedAt: now - 1,
  expiresAt: now + 1000, scopes: ['read_schedule', 'propose_schedule'] };
const permit = (overrides = {}) => authorizeSchedule({
  principal: staff, trip, grant, action: 'read_schedule', now, writeAudit: () => true, ...overrides
});
test('owner can read and apply own schedule; other traveler cannot', () => {
  for (const action of ['read_schedule', 'propose_schedule', 'apply_schedule'])
    assert.deepEqual(permit({ principal: owner, grant: null, action }), { allowed: true, mode: 'owner' });
  assert.equal(permit({ principal: { id: 'traveler_B', roles: ['traveler'] }, grant: null }).allowed, false);
});
test('library or admin role alone cannot access schedule even with grant', () => {
  for (const roles of [['library'], ['admin'], []])
    assert.equal(permit({ principal: { id: staff.id, roles } }).allowed, false);
});
test('support can read and propose only with bound live case; cannot apply', () => {
  assert.deepEqual(permit(), { allowed: true, mode: 'support' });
  assert.equal(permit({ action: 'propose_schedule' }).allowed, true);
  assert.equal(permit({ action: 'apply_schedule' }).reason, 'traveler_approval_required');
  for (const action of ['read_email', 'read_payment', 'list_all_trips', 'read_booking_secret'])
    assert.equal(permit({ action }).allowed, false);
});
test('no case, closed case, revoked case, or case outside its trip or staff is denied', () => {
  for (const g of [null, { ...grant, status: 'closed' }, { ...grant, status: 'revoked' },
    { ...grant, staffId: 'staff_B' }, { ...grant, ownerId: 'traveler_B' }, { ...grant, tripId: 'trip_B' }])
    assert.equal(permit({ grant: g }).allowed, false);
  assert.equal(permit({ trip: { ...trip, id: 'trip_B' } }).allowed, false);
});
test('expiration, not-yet-valid, noninteger and excessive duration are denied', () => {
  for (const g of [{ ...grant, expiresAt: now }, { ...grant, issuedAt: now + 1 },
    { ...grant, expiresAt: Infinity }, { ...grant, issuedAt: -1 },
    { ...grant, expiresAt: grant.issuedAt + SUPPORT_MAX_DURATION_MS + 1 }])
    assert.equal(permit({ grant: g }).allowed, false);
  assert.equal(permit({ now: NaN }).allowed, false);
});
test('read-only case cannot propose; unauthorized basis and scope are denied', () => {
  assert.equal(permit({ grant: { ...grant, scopes: ['read_schedule'] } }).allowed, true);
  assert.equal(permit({ grant: { ...grant, scopes: ['read_schedule'] }, action: 'propose_schedule' }).allowed, false);
  for (const g of [{ ...grant, grantedBy: 'staff_A' }, { ...grant, basis: 'incident' },
    { ...grant, scopes: ['propose_schedule'] }, { ...grant, scopes: ['read_schedule', 'apply_schedule'] }])
    assert.equal(permit({ grant: g }).allowed, false);
});
test('successful and denied support access is audited without schedule or private data', () => {
  const events = [];
  const writeAudit = e => { events.push(e); return true; };
  assert.equal(permit({ writeAudit }).allowed, true);
  assert.equal(permit({ writeAudit, action: 'apply_schedule' }).allowed, false);
  assert.deepEqual(events.map(e => e.outcome), ['allowed', 'denied']);
  assert.deepEqual(Object.keys(events[0]).sort(), ['actorId', 'tripId', 'caseId', 'action', 'outcome', 'reason', 'at'].sort());
  assert.equal(JSON.stringify(events).includes(trip.secret), false);
});
test('fail closed on audit failure or missing trusted ownership/identity', () => {
  for (const writeAudit of [undefined, () => false, () => { throw Error('offline'); }, () => Promise.resolve(true)])
    assert.equal(permit({ writeAudit }).reason, 'audit_unavailable');
  assert.equal(permit({ principal: null }).allowed, false);
  assert.equal(permit({ trip: { id: 'trip_A' } }).allowed, false);
});
