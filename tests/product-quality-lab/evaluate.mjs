import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function index(rows, label) {
  const result = new Map();
  for (const row of rows) {
    if (!row.id || result.has(row.id)) throw new Error(`Invalid or duplicate ${label} ID: ${row.id}`);
    result.set(row.id, row);
  }
  return result;
}

function counts(rows) {
  return {
    pass: rows.filter(row => row.status === 'pass').length,
    fail: rows.filter(row => row.status === 'fail').length,
    unknown: rows.filter(row => row.status === 'unknown').length,
    total: rows.length,
  };
}

function reviewFacts(ref, snapshot) {
  const actual = index(snapshot.claims, 'claim');
  const expected = index(ref.facts, 'reference fact');
  return [...new Set([...expected.keys(), ...actual.keys()])].map(id => {
    const fact = expected.get(id);
    const claim = actual.get(id);
    let status = 'unknown';
    if (fact?.source && claim) status = isDeepStrictEqual(fact.value, claim.value) ? 'pass' : 'fail';
    return {id, status, critical: fact?.critical ?? claim?.critical ?? false,
      asserted: claim?.asserted ?? false, observed: Boolean(claim), reason: fact?.reason ?? null, source: fact?.source ?? null};
  });
}

function factCoverage(facts) {
  const asserted = facts.filter(row => row.asserted);
  const confirmed = asserted.filter(row => row.status === 'pass').length;
  const assessed = asserted.filter(row => row.status !== 'unknown').length;
  const critical = facts.filter(row => row.critical && (row.source || row.reason));
  return {
    assertionAccuracy: {correct: confirmed, assessed},
    assertionCoverage: {assessed, asserted: asserted.length},
    criticalCoverage: {
      assessed: critical.filter(row => row.status !== 'unknown').length,
      expected: critical.length,
    },
  };
}

function statusOf(pass) {
  if (pass === null) return 'unknown';
  return pass ? 'pass' : 'fail';
}

function schedule(snapshot) {
  const seen = new Set();
  const results = [];
  for (const day of snapshot.days) {
    const timeline = day.activities.filter(activity => activity.state === 'scheduled')
      .sort((a, b) => a.start - b.start);
    let previous;
    for (const activity of timeline) {
      const {id, start, end} = activity;
      const checks = {
        unique: !seen.has(id),
        timing: Number.isInteger(start) && Number.isInteger(end) && day.start <= start &&
          start < end && end <= day.end,
        overlap: !previous || previous.end <= start,
        transfer: transferFits(previous, activity),
      };
      seen.add(id);
      results.push(...Object.entries(checks).map(([check, pass]) => ({
        id, date: day.date, check, status: statusOf(pass),
      })));
      if (!previous || end > previous.end) previous = activity;
    }
  }
  return results;
}

function transferFits(previous, activity) {
  if (!previous) return true;
  const transfer = activity.transfer;
  if (transfer?.from !== previous.id || !Number.isInteger(transfer.minimum) || transfer.minimum < 0) return null;
  return previous.end + transfer.minimum <= activity.start;
}

function compareRows(expected, observed) {
  return [...index(expected, 'expectation')].map(([id, row]) => {
    const value = observed.get(id);
    return {id, status: statusOf(value ? isDeepStrictEqual(row.value, value.value) : null)};
  });
}

function protectedItems(ref, snapshot) {
  const actual = index(snapshot.protected, 'protected item');
  return compareRows(ref.protected, actual).map(row =>
    row.status === 'unknown' && snapshot.protectedComplete === true ? {...row, status: 'fail'} : row);
}

function activities(snapshot) {
  const groups = new Map();
  for (const day of snapshot.days) {
    for (const activity of day.activities) {
      const group = groups.get(activity.id) ?? [];
      group.push({...activity, date: day.date, zone: day.zone});
      groups.set(activity.id, group);
    }
  }
  return groups;
}

function changedFields(source, target) {
  if (Array.isArray(source)) {
    if (source.length !== target.length) return ['occurrences'];
    return [...new Set(source.flatMap((row, index) => changedFields(row, target[index])))];
  }
  return Object.keys(source).filter(field => !isDeepStrictEqual(source[field], target[field]));
}

function loss(before, after, select) {
  if (!before || !after) return null;
  const original = select(before);
  const projected = select(after);
  const missing = [];
  const changed = [];
  for (const [id, source] of original) {
    const target = projected.get(id);
    if (!target) {
      missing.push(id);
      continue;
    }
    const fields = changedFields(source, target);
    if (fields.length) changed.push({id, fields});
  }
  return {total: original.size, missing, changed};
}

export function evaluate(ref, run) {
  if (ref.id !== run.caseId || !run.inputDigest || !run.revision ||
      !['synthetic', 'public'].includes(run.sampleKind)) throw new Error('Invalid run identity');
  const {model, saved, displayed} = run.stages;
  const facts = displayed ? reviewFacts(ref, displayed) : null;
  const feasibility = displayed ? schedule(displayed) : null;
  const protection = displayed ? protectedItems(ref, displayed) : null;
  const quality = compareRows(ref.quality, index(run.quality ?? [], 'quality observation'));
  const recovery = compareRows(ref.recovery, index(run.recovery ?? [], 'recovery observation'));
  return {
    caseId: ref.id, revision: run.revision, inputDigest: run.inputDigest, sampleKind: run.sampleKind,
    facts, feasibility, protection, quality, recovery,
    factCoverage: facts && factCoverage(facts),
    criticalFailures: facts?.filter(row => row.critical && row.asserted && row.status === 'fail') ?? [],
    unverifiedAssertions: facts?.filter(row => row.asserted && row.status === 'unknown') ?? [],
    metrics: {
      facts: facts && counts(facts), feasibility: feasibility && counts(feasibility),
      protection: protection && counts(protection), quality: counts(quality), recovery: counts(recovery),
    },
    loss: Object.fromEntries(Object.entries({
      modelToSaved: [model, saved], savedToDisplay: [saved, displayed], modelToDisplay: [model, displayed],
    }).map(([name, [before, after]]) => [name, {
      activities: loss(before, after, activities),
      claims: loss(before, after, snapshot => index(snapshot.claims, 'claim')),
    }])),
  };
}
