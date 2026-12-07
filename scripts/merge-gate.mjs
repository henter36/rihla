#!/usr/bin/env node
// Merge gate for a pull request (docs/COLLABORATION_ar.md). Without branch protection on this
// plan, the merger runs this before merging: the required checks passed on the PR's current head,
// and verify tested it merged with the main that is current now (not an older main).
//   GH_TOKEN=… node scripts/merge-gate.mjs --repo owner/name --pr <n>
export const REQUIRED = ['verify', 'ownership', 'SonarCloud Code Analysis'];
const REPO = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/, SHA = /^[0-9a-f]{40}$/;
// Text from the API printed on one line, without control characters.
export const clean = s => String(s).replaceAll(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 300);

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
// The latest finished run of a check; a run cancelled because a newer one replaced it does not count.
function latest(runs, name) {
  return runs.filter(c => c.name === name && c.status === 'completed' && c.conclusion !== 'cancelled')
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))[0] ?? null;
}

export async function mergeGate({repo, pr, token, fetcher = fetch}) {
  if (!REPO.test(String(repo)) || !/^\d{1,7}$/.test(String(pr))) return {ok: false, problems: ['invalid repository or pull request number']};
  const problems = [];
  let p, main, checks;
  try {
    const [owner, name] = String(repo).split('/');
    p = await get(fetcher, token, ['repos', owner, name, 'pulls', Number(pr)]);
    main = await get(fetcher, token, ['repos', owner, name, 'commits', 'main']);
    if (!SHA.test(String(p.head?.sha))) throw new Error('unexpected head commit');
    checks = await get(fetcher, token, ['repos', owner, name, 'commits', p.head.sha, 'check-runs'], '?per_page=100');
  } catch (e) {
    return {ok: false, problems: [`cannot read the pull request or its checks: ${e.message}`]};
  }
  if (p.state !== 'open') problems.push(`pull request #${pr} is ${p.state}`);
  if (p.base?.ref !== 'main') problems.push(`base is ${p.base?.ref}, not main`);
  if (p.mergeable === false) problems.push('conflicts with main');
  const runs = checks.check_runs ?? [];
  for (const name of REQUIRED) {
    const c = latest(runs, name);
    if (!c) problems.push(`${name}: no finished run on head ${p.head.sha.slice(0, 7)}`);
    else if (c.conclusion !== 'success') problems.push(`${name}: ${c.conclusion}`);
  }
  // verify runs on the merge of the head with main at the time it started. If main moved since,
  // that is not the version that would be merged: update the branch so verify runs again.
  const verify = latest(runs, 'verify'), mainAt = Date.parse(main.commit?.committer?.date);
  if (verify && Number.isFinite(mainAt) && Date.parse(verify.started_at) < mainAt) {
    problems.push(`verify ran before main moved to ${main.sha.slice(0, 7)}: update the branch and let verify run again`);
  }
  return {ok: problems.length === 0, problems, head: p.head.sha, main: main.sha};
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = Object.fromEntries(process.argv.slice(2).reduce((acc, v, i, all) => (v.startsWith('--') ? [...acc, [v.slice(2), all[i + 1]]] : acc), []));
  if (!args.repo || !args.pr || !process.env.GH_TOKEN) { console.error('usage: GH_TOKEN=… merge-gate.mjs --repo owner/name --pr <n>'); process.exit(2); }
  const r = await mergeGate({repo: args.repo, pr: args.pr, token: process.env.GH_TOKEN});
  console.log(r.ok ? `merge gate: pass (head ${clean(r.head).slice(0, 7)} on main ${clean(r.main).slice(0, 7)})` : `merge gate: blocked\n- ${r.problems.map(clean).join('\n- ')}`);
  process.exit(r.ok ? 0 : 1);
}
