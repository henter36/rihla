#!/usr/bin/env node
// Merge gate for a pull request (docs/COLLABORATION_ar.md §4). This plan has no branch protection,
// so the merger runs this immediately before merging, then merges with the head SHA it printed.
// It passes only on proof, never on timing:
//  - the pull request is open, draft === false, into main, and GitHub says it is mergeable (true);
//  - the newest run of each required check, from the expected app, finished with success;
//  - the newest verify run recorded (RIHLA_TESTED) that it tested exactly this head merged
//    with exactly the current main. Any missing or older data blocks.
// Left open (no branch protection): main can still move between this check and the merge call, so
// the merger runs the gate again right before merging and merges with the head SHA it printed.
//   GH_TOKEN=… node scripts/merge-gate.mjs --repo owner/name --pr <n>
export const REQUIRED = [
  {name: 'verify', app: 'github-actions'},
  {name: 'ownership', app: 'github-actions'},
  {name: 'SonarCloud Code Analysis', app: 'sonarqubecloud'},
];
const REPO = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/, SHA = /^[0-9a-f]{40}$/;
// Text from the API printed on one line, without control characters.
export const clean = s => String(s).replaceAll(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 300);
// What verify records about its own checkout (see verify.yml, «Record what this run tests»).
export function testedPair(annotations) {
  const a = (annotations ?? []).filter(x => x?.title === 'RIHLA_TESTED').at(-1);
  const m = /^base=([0-9a-f]{40}) head=([0-9a-f]{40}) merge=([0-9a-f]{40})$/.exec(String(a?.message ?? '').trim());
  return m ? {base: m[1], head: m[2], merge: m[3]} : null;
}

const API = 'https://api.github.com';
// Every path segment encoded, and the request can only ever go to the GitHub API.
function apiUrl(segments, query = '') {
  const u = new URL(`/${segments.map(s => encodeURIComponent(String(s))).join('/')}${query}`, API);
  if (u.origin !== API) throw new Error('unexpected API origin');
  return u;
}
async function get(fetcher, token, segments, query) {
  const u = apiUrl(segments, query);
  const r = await fetcher(u.href, {headers: {Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28'}});
  if (!r.ok) throw new Error(`HTTP ${r.status} on ${u.pathname}`);
  return r.json();
}
// The newest run of a check from the expected app, whatever its state: an older success never
// stands in for a newer run that is queued, still going, failed or was cancelled. Check run ids
// grow with every new run, and a queued run has no start time yet, so the id decides.
function newest(runs, {name, app}) {
  const mine = runs.filter(c => c.name === name && c.app?.slug === app);
  if (mine.some(c => !Number.isSafeInteger(c.id) || c.id < 1)) return {invalid: true};
  return mine.sort((a, b) => b.id - a.id)[0] ?? null;
}
function pullProblems(p, pr) {
  const out = [];
  if (p.state !== 'open') out.push(`pull request #${pr} is ${p.state}`);
  if (p.draft !== false) out.push(`pull request is not confirmed ready (draft: ${p.draft})`);
  if (p.base?.ref !== 'main') out.push(`base is ${p.base?.ref}, not main`);
  if (p.mergeable !== true) out.push(`GitHub has not confirmed it mergeable (${p.mergeable})`);
  return out;
}
function checkProblems(runs, head) {
  const out = [];
  for (const check of REQUIRED) {
    const c = newest(runs, check);
    if (!c) out.push(`${check.name}: no run from ${check.app} on head ${head.slice(0, 7)}`);
    else if (c.invalid) out.push(`${check.name}: a run without a valid id`);
    else if (c.status !== 'completed') out.push(`${check.name}: newest run is ${c.status}`);
    else if (c.conclusion !== 'success') out.push(`${check.name}: newest run ${c.conclusion}`);
  }
  return out;
}
function pairProblems(pair, head, main) {
  if (!pair) return ['verify: no RIHLA_TESTED record of the tested merge'];
  const out = [];
  if (pair.head !== head) out.push(`verify tested head ${pair.head.slice(0, 7)}, not ${head.slice(0, 7)}`);
  if (pair.base !== main) out.push(`verify tested on main ${pair.base.slice(0, 7)}; main is now ${main.slice(0, 7)}: update the branch and let verify run again`);
  return out;
}

export async function mergeGate({repo, pr, token, fetcher = fetch}) {
  if (!REPO.test(String(repo)) || !/^\d{1,7}$/.test(String(pr))) return {ok: false, problems: ['invalid repository or pull request number']};
  const [owner, name] = String(repo).split('/');
  let p, main, runs;
  try {
    p = await get(fetcher, token, ['repos', owner, name, 'pulls', Number(pr)]);
    main = (await get(fetcher, token, ['repos', owner, name, 'commits', 'main'])).sha;
    if (!SHA.test(String(p.head?.sha)) || !SHA.test(String(main))) throw new Error('unexpected head or main commit');
    runs = (await get(fetcher, token, ['repos', owner, name, 'commits', p.head.sha, 'check-runs'], '?per_page=100&filter=all')).check_runs ?? [];
  } catch (e) {
    return {ok: false, problems: [`cannot read the pull request or its checks: ${e.message}`]};
  }
  const problems = [...pullProblems(p, pr), ...checkProblems(runs, p.head.sha)];
  const verify = newest(runs, REQUIRED[0]);
  if (!verify?.invalid && verify?.status === 'completed' && verify.conclusion === 'success') {
    try {
      const notes = await get(fetcher, token, ['repos', owner, name, 'check-runs', verify.id, 'annotations'], '?per_page=100');
      problems.push(...pairProblems(testedPair(notes), p.head.sha, main));
    } catch (e) {
      problems.push(`verify: cannot read what it tested (${e.message})`);
    }
  }
  return {ok: problems.length === 0, problems, head: p.head.sha, main};
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = Object.fromEntries(process.argv.slice(2).reduce((acc, v, i, all) => (v.startsWith('--') ? [...acc, [v.slice(2), all[i + 1]]] : acc), []));
  if (!args.repo || !args.pr || !(process.env.GH_TOKEN || args.gh)) { console.error('usage: GH_TOKEN=… merge-gate.mjs --repo owner/name --pr <n> [--gh <path to gh>]'); process.exit(2); }
  // --gh: go through an authenticated gh CLI instead of a token (e.g. a local session).
  const {execFileSync} = await import('node:child_process');
  const viaGh = async url => {
    try {
      const body = JSON.parse(execFileSync(args.gh, ['api', url.replace(`${API}/`, '')], {encoding: 'utf8', maxBuffer: 16 * 1024 * 1024}));
      return {ok: true, status: 200, json: async () => body};
    } catch {
      return {ok: false, status: 0, json: async () => ({})};
    }
  };
  const r = await mergeGate({repo: args.repo, pr: args.pr, token: process.env.GH_TOKEN, ...(args.gh ? {fetcher: viaGh} : {})});
  console.log(r.ok ? `merge gate: pass — merge with sha=${clean(r.head)} (tested on main ${clean(r.main).slice(0, 7)})` : `merge gate: blocked\n- ${r.problems.map(clean).join('\n- ')}`);
  process.exit(r.ok ? 0 : 1);
}
