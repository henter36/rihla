// Error monitoring policy for the traveler app (#379). Pure and testable: decides whether
// monitoring may start, with which Sentry options, and exactly what an error event may carry.
// Allow-list: an event keeps only the error type, a code-like message, stack positions,
// the release, the environment and the component. No screen text, fields, breadcrumbs,
// requests, tokens, booking data or traveler identity; no replay, screenshots or tracing.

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

const CODE = /^[A-Z][A-Z0-9_]{1,59}$/;
const TYPE = /^[A-Za-z][\w$.]{0,59}$/;
const IDENT = /^[A-Za-z_$<][\w$.<>]{0,79}$/;
const COMPONENT = /^[a-z][a-z0-9-]{0,39}$/;
const int = n => (Number.isSafeInteger(n) && n >= 0 ? n : undefined);
const short = s => (typeof s === 'string' && /^[\w .()-]{1,40}$/.test(s) ? s : undefined);
// Bundle file name only (e.g. index.bundle): no device path, query or user folder.
function fileName(f) {
  if (typeof f !== 'string') return undefined;
  const last = f.split(/[\\/]/).pop().split(/[?#]/)[0];
  return /^[\w.-]{1,80}$/.test(last) ? last : undefined;
}
function frame(f) {
  return {
    filename: fileName(f?.filename),
    function: typeof f?.function === 'string' && IDENT.test(f.function) ? f.function : '?',
    lineno: int(f?.lineno),
    colno: int(f?.colno),
    in_app: f?.in_app === true,
  };
}
function exceptionValue(v) {
  const frames = Array.isArray(v?.stacktrace?.frames) ? v.stacktrace.frames.slice(-50).map(f => frame(f)) : null;
  return {
    type: typeof v?.type === 'string' && TYPE.test(v.type) ? v.type : 'Error',
    // Free text can hold anything the traveler typed or a server returned; only codes pass.
    value: typeof v?.value === 'string' && CODE.test(v.value) ? v.value : '[redacted]',
    mechanism: {type: typeof v?.mechanism?.type === 'string' && IDENT.test(v.mechanism.type) ? v.mechanism.type : 'generic', handled: v?.mechanism?.handled === true},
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

// JS errors only, through the sanitizer. enableNative:false keeps native crash reports
// (which bypass beforeSend) off until reviewed separately.
function sentryOptions(config, current) {
  return {
    dsn: config.dsn,
    environment: config.environment,
    release: config.release,
    enableNative: false,
    enableNativeCrashHandling: false,
    sendDefaultPii: false,
    attachScreenshot: false,
    attachViewHierarchy: false,
    attachThreads: false,
    attachStacktrace: true,
    maxBreadcrumbs: 0,
    beforeBreadcrumb: () => null,
    enableAutoSessionTracking: false,
    sendClientReports: false,
    enableCaptureFailedRequests: false,
    tracesSampleRate: 0,
    enableAutoPerformanceTracing: false,
    enableUserInteractionTracing: false,
    enableAppStartTracking: false,
    enableNativeFramesTracking: false,
    enableStallTracking: false,
    enableWatchdogTerminationTracking: false,
    enableLogs: false,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    beforeSend: event => sanitizeEvent(event, {...current(), environment: config.environment, release: config.release}),
    beforeSendTransaction: () => null,
  };
}

module.exports = {monitoringConfig, sanitizeEvent, sentryOptions, PROJECT_ID};
