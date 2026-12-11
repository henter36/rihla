import {readFile} from 'node:fs/promises';
import {digest, evaluate} from './evaluate.mjs';

function pairKey(run) {
  return JSON.stringify([run.caseId, run.inputDigest, run.sampleKind]);
}

function group(runs) {
  const map = new Map();
  for (const run of runs) {
    const key = pairKey(run);
    if (map.has(key)) throw new Error(`Ambiguous comparison: ${key}`);
    map.set(key, run);
  }
  return map;
}

export function compare(baseline, candidate) {
  const left = group(baseline);
  const right = group(candidate);
  return [...new Set([...left.keys(), ...right.keys()])].sort((a, b) => a.localeCompare(b, 'en')).map(key => {
    const before = left.get(key);
    const after = right.get(key);
    const differences = Object.fromEntries(Object.keys((before ?? after).metrics).map(metric => {
      const first = before?.metrics[metric];
      const second = after?.metrics[metric];
      return [metric, first && second ? {
        pass: second.pass - first.pass, fail: second.fail - first.fail,
        unknown: second.unknown - first.unknown, total: second.total - first.total,
      } : null];
    }));
    return {baseline: before ?? null, candidate: after ?? null, differences};
  });
}

async function read(path) {
  const bytes = await readFile(path);
  return {value: JSON.parse(bytes), sha256: digest(bytes)};
}

export async function report(catalogPath, baselinePath, candidatePath) {
  const [catalog, baseline, candidate] = await Promise.all([catalogPath, baselinePath, candidatePath].map(path => read(path)));
  const evaluateRun = run => {
    const reference = catalog.value.cases.find(item => item.id === run.caseId);
    if (!reference) throw new Error(`Unknown case: ${run.caseId}`);
    return evaluate({...catalog.value, ...reference}, run);
  };
  const measured = new Set([...baseline.value, ...candidate.value].map(run => run.caseId));
  return {
    missingCases: catalog.value.cases.filter(item => !measured.has(item.id)).map(item => item.id),
    version: 1, referenceSha256: catalog.sha256,
    baselineSha256: baseline.sha256, candidateSha256: candidate.sha256,
    cases: compare(baseline.value.map(run => evaluateRun(run)), candidate.value.map(run => evaluateRun(run))),
  };
}
