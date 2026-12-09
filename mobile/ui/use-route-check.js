// Runs the automatic transition check (route-check-model) for the day on screen: today or tomorrow,
// online, once per trip revision and day for the session. Never retried automatically.
import {useEffect, useRef, useState} from 'react';
import rck from './route-check-model.cjs';

// target: {tripId, model, dayId, api} or null (offline, no program, a visit open…).
export function useRouteCheck(target, today) {
  const [checks, setChecks] = useState({});
  const started = useRef(new Set());
  const key = target ? rck.checkKey(target.tripId, target.model, target.dayId) : null;
  const latest = useRef(target);
  latest.current = target;
  useEffect(() => {
    const t = latest.current;
    if (!key || started.current.has(key) || !rck.autoCheckable(t.model, t.dayId, today)) return;
    started.current.add(key);
    const put = value => setChecks(c => ({...c, [key]: value}));
    put({state: 'checking'});
    rck.runCheck(t.api, t.model, t.dayId).then(put).catch(() => put({state: 'failed'}));
  }, [key, today]);
  return key ? checks[key] ?? null : null;
}
