// #19: schedule authorization contract; inputs MUST come from trusted server-side
// identity, trip ownership and support-case storage, never a request body.
// Not wired to the legacy shared-token development HTTP server.
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const validId = value => typeof value === 'string' && ID.test(value);
const safeId = value => validId(value) ? value : null;
const actions = new Set(['read_schedule', 'propose_schedule', 'apply_schedule']);
export const SUPPORT_MAX_DURATION_MS = 24 * 60 * 60 * 1000;
const deny = reason => ({ allowed: false, reason });
const allow = mode => ({ allowed: true, mode });

function evaluate({ principal, trip, grant, action, now }) {
  if (!validId(principal?.id) || !Array.isArray(principal?.roles)) return deny('identity_required');
  if (!validId(trip?.id) || !validId(trip?.ownerId)) return deny('ownership_required');
  if (!actions.has(action)) return deny('action_not_supported');
  if (principal.id === trip.ownerId && principal.roles.includes('traveler')) return allow('owner');
  if (!principal.roles.includes('support')) return deny('role_required');
  if (action === 'apply_schedule') return deny('traveler_approval_required');
  if (!grant || !validId(grant.id) || grant.status !== 'active') return deny('active_case_required');
  if (grant.staffId !== principal.id || grant.tripId !== trip.id || grant.ownerId !== trip.ownerId)
    return deny('case_scope_mismatch');
  // Initial pilot supports traveler-authorized cases only. Incident-based access
  // stays disabled until its separate governance and notification flow exists.
  if (grant.basis !== 'traveler_request' || grant.grantedBy !== trip.ownerId)
    return deny('traveler_grant_required');
  if (![now, grant.issuedAt, grant.expiresAt].every(Number.isSafeInteger) ||
      grant.issuedAt < 0 || grant.issuedAt > now || grant.expiresAt <= now ||
      grant.expiresAt <= grant.issuedAt ||
      grant.expiresAt - grant.issuedAt > SUPPORT_MAX_DURATION_MS)
    return deny('case_time_invalid');
  if (!Array.isArray(grant.scopes) ||
      !grant.scopes.every(scope => scope === 'read_schedule' || scope === 'propose_schedule') ||
      !grant.scopes.includes('read_schedule') || !grant.scopes.includes(action))
    return deny('case_permission_required');
  return allow('support');
}

// The audit sink must synchronously commit an event to a restricted, durable
// store and return true. Failure to record MUST deny support access. A decision
// is not a session token; check again on every operation and before committing
// any proposal. This function does not read, modify, or serialize the schedule.
export function authorizeSchedule({ principal, trip, grant, action, now = Date.now(), writeAudit } = {}) {
  const result = evaluate({ principal, trip, grant, action, now });
  const supportAttempt = Array.isArray(principal?.roles) && principal.roles.includes('support') ||
    grant !== undefined && grant !== null;
  if (!supportAttempt || (result.allowed && result.mode === 'owner')) return result;
  const event = Object.freeze({
    actorId: safeId(principal?.id), tripId: safeId(trip?.id), caseId: safeId(grant?.id),
    action: actions.has(action) ? action : 'other',
    outcome: result.allowed ? 'allowed' : 'denied',
    reason: result.allowed ? 'support_case' : result.reason,
    at: Number.isSafeInteger(now) && now >= 0 ? now : null,
  });
  try {
    if (typeof writeAudit !== 'function' || writeAudit(event) !== true) return deny('audit_unavailable');
  } catch { return deny('audit_unavailable'); }
  return result;
}
