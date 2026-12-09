// Error monitoring bridge (#379). Starts only when the build carries an approved DSN and
// environment (see monitoring-policy.cjs) and only while the new traveler shell is open on
// a server, never in preview data or the legacy screens. A monitoring failure never reaches
// the traveler: every call here is contained.
import {useEffect} from 'react';
import * as Sentry from '@sentry/react-native';
import policy from './monitoring-policy.cjs';
import app from '../app.json';

const state = {active: false, component: null, started: false};
const current = () => ({active: state.active, component: state.component});

// Expo inlines EXPO_PUBLIC_* at build time; nothing is read from the device or the repo.
function config() {
  return policy.monitoringConfig({
    dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
    environment: process.env.EXPO_PUBLIC_RIHLA_MONITORING_ENV,
    release: `rihla-mobile@${app.expo.version}`,
  });
}

// Returns a stop function; events outside an active window are dropped by the policy.
export function startMonitoring(component) {
  try {
    const c = config();
    if (!c) return () => {};
    if (!state.started) {
      Sentry.init(policy.sentryOptions(c, current));
      state.started = true;
    }
    state.active = true;
    state.component = component;
  } catch {
    return () => {};
  }
  return () => {
    state.active = false;
  };
}

// Rendered next to the shell on a server only; leaving it stops monitoring.
export function MonitoringScope({component}) {
  useEffect(() => startMonitoring(component), [component]);
  return null;
}
