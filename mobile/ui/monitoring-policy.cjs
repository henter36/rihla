// Error monitoring policy for the traveler app (#379). Pure and testable: decides whether
// monitoring may start, with which Sentry options, and exactly what an error event may carry.
// Allow-list: an event keeps only the error type, a code-like message, stack positions,
// the release, the environment and the component. No screen text, fields, breadcrumbs,
// requests, tokens, booking data or traveler identity; no replay, screenshots or tracing.
// JavaScript errors only (owner, #445): no native crash path, no build-time tool.

// rihla-mobile on Sentry's US region only. Another project or region is refused.
const PROJECT_ID = '4512562368151552';
const DSN = /^https:\/\/[0-9a-f]{32}@o\d{1,20}\.ingest\.us\.sentry\.io\/(\d{1,20})$/;
// Real traveler data waits for production auth and the privacy review (#19/#30).
const ENVIRONMENTS = new Set(['test', 'development']);
const RELEASE = /^rihla-mobile@\d{1,4}\.\d{1,4}\.\d{1,4}(?:-[a-z0-9.]{1,20})?$/;

function monitoringConfig({dsn, environment, release} = {}) {
  if (typeof dsn !== 'string' || typeof environment !== 'string' || typeof release !== 'string') return null;
  const m = DSN.exec(dsn.trim());
  if (m?.[1] !== PROJECT_ID || !ENVIRONMENTS.has(environment) || !RELEASE.test(release)) return null;
  return {dsn: dsn.trim(), environment, release};
}

// Exact allow-lists (GPT review of #445): a shape is not enough, since a booking reference
// (ABC123) or a name written as ALI_ALQAHTANI looks like a code. A message is kept only when it
// is one of the error codes the app itself handles; the type only when it is a built-in error.
const KNOWN_CODES = new Set([
  'BOOKING_DAY_NOT_FOUND', 'BOOKING_LINK_MISMATCH', 'BOOKING_PREVIEW_STALE',
  'BOOKING_REVISION_CONFLICT', 'BOOKING_SERVICE_NOT_FOUND', 'DAY_ROUTE_ARRIVAL_CONFLICT',
  'DURATION_REQUIRED', 'EDIT_ACTIVITY_NOT_FOUND', 'EDIT_COMPLETION_UNAVAILABLE',
  'EDIT_DAY_NOT_FOUND', 'EDIT_DUPLICATE_ACTIVITY', 'EDIT_INPUT_INVALID', 'EDIT_PROTECTED_ACTIVITY',
  'EDIT_REPLACEMENT_UNAVAILABLE', 'EDIT_REVISION_CONFLICT', 'EDIT_SLOT_CONFLICT',
  'GENERATION_DRAFT_UNAVAILABLE', 'GENERATION_EDIT_STALE', 'GENERATION_REQUEST_ID_REUSED',
  'LOCATION_APPROXIMATE', 'LOCATION_BUSY', 'LOCATION_DENIED', 'LOCATION_DISABLED',
  'LOCATION_FOREGROUND_REQUIRED', 'LOCATION_INVALID', 'LOCATION_STALE', 'LOCATION_TIMEOUT',
  'LODGING_CHECKOUT_AFTER_CHECKIN', 'LODGING_NIGHTS_INVALID', 'LODGING_PREVIEW_STALE',
  'LODGING_REVISION_CONFLICT', 'LODGING_STAY_INVALID', 'NOT_FOUND', 'NO_FREE_GAP',
  'PLACE_REQUIRED', 'REFERENCE_APPROVAL_STALE', 'ROUTE_ARRIVAL_CONFLICT',
  'ROUTE_ESTIMATE_UNAVAILABLE', 'ROUTE_PLACE_CONFIRMATION_REQUIRED', 'ROUTE_REVIEW_EXPIRED',
  'ROUTE_SAVED_PLACE_OBSOLETE', 'ROUTE_SELECTION_MISMATCH',
]);
const ERROR_TYPES = new Set(['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'EvalError', 'URIError', 'AggregateError']);
const MECHANISMS = new Set(['onerror', 'onunhandledrejection', 'generic']);
// The app's own bundle names only (Hermes on iOS/Android, the web export).
const BUNDLE = /^(?:index(?:\.(?:ios|android))?\.bundle|main\.jsbundle|entry-[0-9a-f]{8,64}\.js)$/;
const COMPONENT = /^[a-z][a-z0-9-]{0,39}$/;
const int = n => (Number.isSafeInteger(n) && n >= 0 ? n : undefined);
const short = s => (typeof s === 'string' && /^[\w .()-]{1,40}$/.test(s) ? s : undefined);
// Bundle file name only (e.g. index.bundle): no device path, query or user folder.
function fileName(f) {
  if (typeof f !== 'string') return undefined;
  const last = f.split(/[\\/]/).pop().split(/[?#]/)[0];
  return BUNDLE.test(last) ? last : undefined;
}
function frame(f) {
  return {
    filename: fileName(f?.filename),
    // Never the function name: a message with line breaks can be read as a stack line, so the
    // name may be traveler text. Positions with the release are enough to find the code.
    function: '?',
    lineno: int(f?.lineno),
    colno: int(f?.colno),
    in_app: f?.in_app === true,
  };
}
function exceptionValue(v) {
  const frames = Array.isArray(v?.stacktrace?.frames) ? v.stacktrace.frames.slice(-50).map(f => frame(f)) : null;
  return {
    type: ERROR_TYPES.has(v?.type) ? v.type : 'Error',
    // Free text can hold anything the traveler typed or a server returned; only known codes pass.
    value: KNOWN_CODES.has(v?.value) ? v.value : '[redacted]',
    mechanism: {type: MECHANISMS.has(v?.mechanism?.type) ? v.mechanism.type : 'generic', handled: v?.mechanism?.handled === true},
    ...(frames ? {stacktrace: {frames}} : {}),
  };
}

// Builds a new event from allowed fields; anything else in the original is dropped.
// Returns null (nothing is sent) for non-error events or when monitoring is inactive.
function sanitizeEvent(event, {active, component, environment, release} = {}) {
  const values = event?.exception?.values;
  if (!active || !Array.isArray(values) || values.length === 0) return null;
  const os = event.contexts?.os;
  return {
    ...(typeof event.event_id === 'string' && /^[0-9a-f]{32}$/.test(event.event_id) ? {event_id: event.event_id} : {}),
    ...(typeof event.timestamp === 'number' && Number.isFinite(event.timestamp) ? {timestamp: event.timestamp} : {}),
    platform: 'javascript',
    level: event.level === 'fatal' ? 'fatal' : 'error',
    release,
    environment,
    tags: {component: COMPONENT.test(component ?? '') ? component : 'unknown'},
    ...(short(event.sdk?.name) && short(event.sdk?.version) ? {sdk: {name: event.sdk.name, version: event.sdk.version}} : {}),
    ...(short(os?.name) ? {contexts: {os: {name: os.name, ...(short(os.version) ? {version: os.version} : {})}}} : {}),
    exception: {values: values.slice(-5).map(v => exceptionValue(v))},
  };
}

// Errors only, through the sanitizer. No tracesSampleRate: leaving it out keeps tracing off
// (even 0 would enable it). @sentry/core alone (MIT, owner choice #445): no native
// layer, no build tool; every event passes beforeSend.
function sentryOptions(config, current) {
  return {
    dsn: config.dsn,
    environment: config.environment,
    release: config.release,
    sendDefaultPii: false,
    attachStacktrace: true,
    maxBreadcrumbs: 0,
    beforeBreadcrumb: () => null,
    sendClientReports: false,
    enableLogs: false,
    integrations: [],
    beforeSend: event => sanitizeEvent(event, {...current(), environment: config.environment, release: config.release}),
  };
}

// Hermes/JSC stack lines: "at fn (file:1:2)", "at fn (address at file:1:2)", "fn@file:1:2".
// Plain string steps, no backtracking pattern; long lines are cut first.
const POSITION = /:(\d{1,9}):(\d{1,9})$/;
function stackLine(raw) {
  let s = String(raw).slice(0, 500).trim(), fn = '?';
  if (s.startsWith('at ')) {
    s = s.slice(3);
    const open = s.lastIndexOf(' (');
    if (open >= 0 && s.endsWith(')')) {
      fn = s.slice(0, open) || '?';
      s = s.slice(open + 2, -1);
    }
    if (s.startsWith('address at ')) s = s.slice(11);
  } else {
    const at = s.indexOf('@');
    if (at >= 0) {
      fn = s.slice(0, at) || '?';
      s = s.slice(at + 1);
    }
  }
  const m = POSITION.exec(s);
  if (!m) return undefined;
  return {filename: s.slice(0, m.index), function: fn, lineno: Number(m[1]), colno: Number(m[2]), in_app: !s.includes('node_modules')};
}

// The client the app uses. core: @sentry/core; send(url, init): the platform fetch.
// Returns capture(error, fatal); nothing here throws to the caller.
function createMonitor({core, config, current, send}) {
  const stackParser = core.createStackParser([50, stackLine]);
  class RihlaClient extends core.Client {
    eventFromException(exception, hint) {
      return Promise.resolve(core.eventFromUnknownInput(this, stackParser, exception, hint));
    }
    eventFromMessage() {
      return Promise.resolve({}); // messages are not errors; sanitizeEvent drops them
    }
  }
  const transport = options => core.createTransport(options, request =>
    send(options.url, {method: 'POST', body: request.body, headers: {'Content-Type': 'application/x-sentry-envelope'}}).then(r => ({statusCode: r.status})),
  );
  const client = new RihlaClient({...sentryOptions(config, current), transport, stackParser});
  client.init();
  return {
    client,
    capture(error, fatal) {
      try {
        // A fresh scope: no user, tags, context or breadcrumbs from anywhere else.
        const scope = new core.Scope();
        scope.setClient(client);
        scope.setLevel(fatal ? 'fatal' : 'error');
        client.captureException(error, {mechanism: {type: 'onerror', handled: !fatal}}, scope);
      } catch {
        // Monitoring never reaches the traveler.
      }
    },
  };
}

module.exports = {monitoringConfig, sanitizeEvent, sentryOptions, createMonitor, stackLine, PROJECT_ID, KNOWN_CODES};
