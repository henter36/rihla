#!/usr/bin/env node
// Should branch feedback run for this event? (owner, 2026-12-07: fewer runs, same assurance.)
// Skip only an automatic push run on a branch that has an open pull request into main: verify,
// ownership and SonarCloud check every push there, on the branch merged with main. A manual run
// always runs, and so does any run where the answer cannot be confirmed.
//   env: GITHUB_EVENT_NAME, GITHUB_REPOSITORY, GITHUB_REF_NAME, GITHUB_SHA, GH_TOKEN; writes run=true|false.

// The skip is only safe when this commit's verify runs the same SonarJS check and records what it
// tested; a branch still carrying the old verify (before #324) keeps its full report.
export function verifyCovers(verifyYml) {
  return typeof verifyYml === 'string' && verifyYml.includes('scripts/sonar-local.mjs') && verifyYml.includes('title=RIHLA_TESTED');
}

export async function feedbackDecision({event, repo, branch, sha, token, verifyYml, fetcher = fetch}) {
  if (event !== 'push') return {run: true, reason: `${event || 'unknown'} event: always runs`};
  if (!verifyCovers(verifyYml)) return {run: true, reason: 'this commit\'s verify does not run the shared SonarJS check: runs'};
  const [owner] = String(repo).split('/');
  if (!owner || !branch || !token) return {run: true, reason: 'missing repository, branch or token: runs'};
  const head = encodeURIComponent(`${owner}:${branch}`);
  const url = `https://api.github.com/repos/${repo}/pulls?state=open&base=main&head=${head}`;
  let list;
  try {
    const r = await fetcher(url, {headers: {Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28'}});
    if (!r.ok) return {run: true, reason: `pull request query failed (HTTP ${r.status}): runs`};
    list = await r.json();
  } catch (e) {
    return {run: true, reason: `pull request query failed (${String(e?.message ?? e).slice(0, 120)}): runs`};
  }
  if (!Array.isArray(list)) return {run: true, reason: 'unexpected pull request answer: runs'};
  // Only a ready (not draft) PR into main whose head is exactly this branch, in this repository, at
  // exactly the pushed commit: then verify on the PR runs on this very commit merged with main.
  const pr = list.find(p => p?.state === 'open' && p.base?.ref === 'main' && p.head?.ref === branch && p.head?.repo?.full_name === repo);
  if (!pr) return {run: true, reason: 'no open pull request into main: runs'};
  if (pr.draft !== false) return {run: true, reason: `pull request #${pr.number} is not confirmed ready: runs`};
  if (!sha || pr.head?.sha !== sha) return {run: true, reason: `pull request #${pr.number} head is not the pushed commit: runs`};
  return {run: false, reason: `pull request #${pr.number} into main is open: verify covers this push`};
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const {appendFileSync} = await import('node:fs');
  const {readFileSync} = await import('node:fs');
  let verifyYml = null;
  try { verifyYml = readFileSync('.github/workflows/verify.yml', 'utf8'); } catch { verifyYml = null; }
  const d = await feedbackDecision({event: process.env.GITHUB_EVENT_NAME, repo: process.env.GITHUB_REPOSITORY, branch: process.env.GITHUB_REF_NAME, sha: process.env.GITHUB_SHA, token: process.env.GH_TOKEN, verifyYml});
  console.log(`::notice::branch feedback ${d.run ? 'runs' : 'skipped'} — ${d.reason}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `run=${d.run}\n`);
}
