import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const read = path => {
  const bytes = readFileSync(path);
  return {data: JSON.parse(bytes), sha256: digest(bytes)};
};
const finiteNonnegative = value => Number.isFinite(value) && value >= 0;

function captureFingerprint(provider, sample) {
  const {captureSha256, ...observation} = sample;
  const expected = digest(JSON.stringify({provider, observation}));
  if (captureSha256 !== expected) throw new Error('Normalized route capture fingerprint mismatch');
  return expected;
}

function reviewGeometry(captureSha256, referenceSha256, review) {
  if (!review) return 'unreviewed';
  if (review.captureSha256 !== captureSha256 ||
      review.referenceSha256 !== referenceSha256 || !review.reviewer || !review.note ||
      !['matched', 'different', 'uncertain'].includes(review.geometry)) {
    throw new Error('Invalid route review or mismatched evidence fingerprints');
  }
  return review.geometry;
}

function delta(value, expected, unit, basis) {
  if (!finiteNonnegative(value) || !finiteNonnegative(expected)) return null;
  const difference = value - expected;
  return {unit, basis, estimate: value, reference: expected, difference, absoluteError: Math.abs(difference)};
}

export function assess({reference, capture, reviews}) {
  if (!capture.data.provider || !['public', 'synthetic'].includes(capture.data.sampleKind)) {
    throw new Error('Capture requires a provider and a sample kind');
  }
  if (capture.data.referenceSha256 !== reference.sha256) throw new Error('Capture reference fingerprint mismatch');
  const byCase = new Map();
  for (const sample of capture.data.samples) {
    if (byCase.has(sample.caseId)) throw new Error('Duplicate case capture');
    if (!reference.data.cases.some(item => item.id === sample.caseId)) throw new Error('Unknown case capture');
    byCase.set(sample.caseId, sample);
  }
  const byReview = new Map();
  for (const review of reviews.data) {
    if (byReview.has(review.caseId)) throw new Error('Duplicate geometry review');
    if (!byCase.has(review.caseId)) throw new Error('Review has no corresponding capture');
    byReview.set(review.caseId, review);
  }

  const cases = reference.data.cases.map(item => {
    const sample = byCase.get(item.id);
    if (!sample) return {caseId:item.id, status:'no_capture', distance:null, time:null};
    if (sample.mode !== item.mode) return {caseId:item.id, status:'mode_mismatch', distance:null, time:null};
    if (sample.status === 'unavailable') return {
      caseId:item.id, status:'provider_unavailable', reason:sample.reason ?? null, distance:null, time:null,
    };
    if (sample.status !== 'estimated') {
      throw new Error('Invalid route capture');
    }
    const sampleSha256 = captureFingerprint(capture.data.provider, sample);
    const geometry = reviewGeometry(sampleSha256, reference.sha256, byReview.get(item.id));
    return {
      caseId:item.id, status:geometry,
      distance:geometry === 'matched' ? delta(sample.meters,item.distanceMeters,'m','published_distance') : null,
      time:geometry === 'matched' ? delta(sample.seconds,item.durationSeconds,'s',item.durationBasis) : null,
    };
  });
  return {
    provider:capture.data.provider, sampleKind:capture.data.sampleKind,
    referenceSha256:reference.sha256, captureSha256:capture.sha256, reviewSha256:reviews.sha256, cases,
    coverage:{total:cases.length, geometryMatched:cases.filter(item=>item.status==='matched').length,
      distanceCompared:cases.filter(item=>item.distance!==null).length,
      timeCompared:cases.filter(item=>item.time!==null).length},
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [reference, capture, reviews, ...extra] = process.argv.slice(2);
  if (!reference || !capture || !reviews || extra.length) throw new Error('Usage: node assess.mjs cases.json capture.json reviews.json');
  console.log(JSON.stringify(assess({reference:read(reference),capture:read(capture),reviews:read(reviews)}),null,2));
}
