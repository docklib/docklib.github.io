'use strict';
// SAFE gate (fleet, 12-18): the deploy runs only for a commit that is the merge of a PR the safety judge passed at
// its final head, or that exactly undoes the last such deploy. GitHub rulesets are not on our plan for private repos,
// so this job is what stops a plain `gh pr merge` without SAFE. It fails closed: no PR, an API error or a missing or
// stale SAFE stops the deploy. The rule matches fleet's delegate.PinnedSafe: the PR has the label safe-to-deploy and
// the latest "safe-to-deploy: <40 hex>" line in its comments names the PR's head sha.

const LABEL = 'safe-to-deploy';
const SAFE_LINE = /safe-to-deploy: ([0-9a-f]{40})\b/g;
const short = (s) => String(s || '').slice(0, 12);

function pinnedSafe(labels, comments, head) {
  if (!labels.some((l) => String(l).toLowerCase() === LABEL)) return { ok: false, why: `label ${LABEL} is missing` };
  for (let i = comments.length - 1; i >= 0; i--) {
    const m = [...String(comments[i] || '').matchAll(SAFE_LINE)];
    if (!m.length) continue;
    const pinned = m[m.length - 1][1];
    if (pinned === head) return { ok: true };
    return { ok: false, why: `the latest SAFE names ${short(pinned)}, but the PR head is ${short(head)} (stale SAFE)` };
  }
  return { ok: false, why: `no comment has a line "${LABEL}: ${head}"` };
}

// prCheck finds the one merged PR whose merge commit is sha and checks its SAFE.
async function prCheck(api, sha) {
  const prs = (await api.pullsForCommit(sha)).filter((p) => p.merged_at && p.merge_commit_sha === sha);
  if (prs.length === 0) return { ok: false, why: `no merged PR has ${short(sha)} as its merge commit (a direct push or an unmerged branch)` };
  if (prs.length > 1) return { ok: false, why: `${prs.length} merged PRs claim ${short(sha)}: ${prs.map((p) => '#' + p.number).join(', ')}` };
  const pr = prs[0];
  const r = pinnedSafe((pr.labels || []).map((l) => l.name), await api.comments(pr.number), pr.head.sha);
  return { ...r, pr: pr.number, head: pr.head.sha };
}

// check decides one deploy. A revert passes by itself only when it puts back exactly the tree of sha^1^1 (first
// parents only, so a merge commit's PR side is never used) and sha^1^1 is itself the merge of a PR with SAFE. So a
// revert never restores a tree that was never SAFE; any other revert needs its own SAFE.
async function check(api, sha) {
  const r = await prCheck(api, sha);
  if (r.ok) return { ok: true, msg: `PR #${r.pr} has SAFE at its head ${short(r.head)}` };
  const c = await api.commit(sha);
  const parent = c.parents[0];
  if (parent) {
    const grand = (await api.commit(parent)).parents[0];
    if (grand && (await api.commit(grand)).tree === c.tree) {
      const g = await prCheck(api, grand);
      if (g.ok) return { ok: true, msg: `${short(sha)} restores exactly the tree of ${short(grand)}, the merge of PR #${g.pr} (SAFE at ${short(g.head)})` };
    }
  }
  const pr = r.pr ? `PR #${r.pr}` : 'none';
  const head = r.head ? short(r.head) : short(sha);
  return { ok: false, pr, head, why: r.why, msg: `Deploy stopped. PR: ${pr}. Head: ${head}. Missing: ${r.why}. Ask the judge for SAFE on this head (then re-run this workflow), or revert.` };
}

function githubApi(github, owner, repo) {
  return {
    pullsForCommit: (sha) => github.paginate(github.rest.repos.listPullRequestsAssociatedWithCommit, { owner, repo, commit_sha: sha, per_page: 100 }),
    comments: async (n) => (await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: n, per_page: 100 })).map((c) => c.body || ''),
    commit: async (sha) => {
      const { data } = await github.rest.git.getCommit({ owner, repo, commit_sha: sha });
      return { tree: data.tree.sha, parents: data.parents.map((p) => p.sha) };
    },
  };
}

async function run({ github, context, core }) {
  let r;
  try {
    r = await check(githubApi(github, context.repo.owner, context.repo.repo), context.sha);
  } catch (e) {
    r = { ok: false, msg: `Deploy stopped. Commit: ${short(context.sha)}. Missing: the SAFE gate could not read GitHub (${e.status || ''} ${e.message}). Re-run this workflow; if it fails again, ask the judge or revert.` };
  }
  if (r.ok) core.info(`SAFE gate passed: ${r.msg}`);
  else core.setFailed(r.msg);
  try {
    await core.summary.addRaw(`${r.ok ? 'SAFE gate passed: ' : ''}${r.msg}\n`).write();
  } catch (e) {
    core.warning(`job summary not written: ${e.message}`);
  }
}

module.exports = { pinnedSafe, check, run, githubApi };
