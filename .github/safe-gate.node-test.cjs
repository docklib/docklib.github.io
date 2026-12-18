/* SAFE gate of the deploy workflow (.github/safe-gate.cjs): node --test .github/safe-gate.node-test.cjs   (no network)
   GitHub is a fake client here, with the same calls the gate makes in Actions (paginate, git.getCommit). */
const test = require('node:test');
const assert = require('node:assert/strict');
const gate = require('./safe-gate.cjs');

const sha = (c) => c.repeat(40);
const HEAD = sha('a'), OLD = sha('b'), M = sha('c'), BASE = sha('d'), R = sha('e'), SIDE = sha('f'), M0 = sha('1');
const safe = (h) => `**SAFE** at \`${h.slice(0, 7)}\`.\n\nChecks: fine.\n\nsafe-to-deploy: ${h}`;

function world({ prs = [], comments = {}, commits = {}, fail = false } = {}) {
  const rest = {
    repos: { listPullRequestsAssociatedWithCommit: 'pulls' },
    issues: { listComments: 'comments' },
    git: {
      getCommit: async ({ commit_sha }) => {
        const c = commits[commit_sha];
        if (!c) throw Object.assign(new Error('Not Found'), { status: 404 });
        return { data: { tree: { sha: c.tree }, parents: c.parents.map((p) => ({ sha: p })) } };
      },
    },
  };
  const paginate = async (fn, args) => {
    if (fail) throw Object.assign(new Error('Resource not accessible by integration'), { status: 403 });
    if (fn === 'pulls') return prs.filter((p) => (p.contains || [p.merge_commit_sha]).includes(args.commit_sha));
    if (fn === 'comments') return (comments[args.issue_number] || []).flat().map((body) => ({ body }));
    throw new Error('unexpected call');
  };
  return { rest, paginate };
}

async function decide(w, at) {
  const out = { failed: null, info: [], summary: '' };
  const core = {
    info: (m) => out.info.push(m),
    warning: () => {},
    setFailed: (m) => { out.failed = m; },
    summary: { addRaw(t) { out.summary += t; return this; }, write: async () => {} },
  };
  await gate.run({ github: world(w), context: { sha: at, repo: { owner: 'senty-au', repo: 'english-ocean-speak' } }, core });
  return out;
}

const merged = (over = {}) => ({ number: 5, merged_at: '2026-12-18T00:00:00Z', merge_commit_sha: M, head: { sha: HEAD }, labels: [{ name: 'safe-to-deploy' }], ...over });
const squash = { [M]: { tree: 'T1', parents: [BASE] }, [BASE]: { tree: 'T0', parents: [] } };

test('a squash merge with the label and SAFE at its head deploys', async () => {
  const o = await decide({ prs: [merged()], comments: { 5: [[safe(HEAD)]] }, commits: squash }, M);
  assert.equal(o.failed, null);
  assert.match(o.summary, /SAFE gate passed: PR #5/);
});

test("the judge's own verdict format passes: the safe-to-deploy line decides, not the heading", async () => {
  const body = `**Judge: SAFE** at \`aaaaaaa\`.\n\nsafe-to-deploy: ${HEAD}`;
  const o = await decide({ prs: [merged()], comments: { 5: [[body]] }, commits: squash }, M);
  assert.equal(o.failed, null);
});

test('a PR without any SAFE comment stops the deploy and says PR, head and what is missing', async () => {
  const o = await decide({ prs: [merged()], comments: { 5: [['looks good']] }, commits: squash }, M);
  assert.match(o.failed, /PR: PR #5\. Head: aaaaaaaaaaaa\. Missing: no comment has a line "safe-to-deploy: a{40}"/);
  assert.match(o.failed, /Ask the judge for SAFE .* or revert/);
  assert.equal(o.summary.trim(), o.failed);
});

test('the label removed after SAFE stops the deploy (that is how the judge withdraws a SAFE)', async () => {
  const o = await decide({ prs: [merged({ labels: [] })], comments: { 5: [[safe(HEAD)]] }, commits: squash }, M);
  assert.match(o.failed, /label safe-to-deploy is missing/);
});

test('SAFE on an old head stops the deploy', async () => {
  const o = await decide({ prs: [merged()], comments: { 5: [[safe(OLD)]] }, commits: squash }, M);
  assert.match(o.failed, /latest SAFE names bbbbbbbbbbbb, but the PR head is aaaaaaaaaaaa \(stale SAFE\)/);
});

test('SAFE on an old head, then a new SAFE on the head two pages later, deploys', async () => {
  const filler = Array.from({ length: 100 }, (_, i) => `note ${i}`);
  const o = await decide({ prs: [merged()], comments: { 5: [[safe(OLD), ...filler.slice(1)], filler, [safe(HEAD)]] }, commits: squash }, M);
  assert.equal(o.failed, null);
});

test('the latest SAFE line wins: a later SAFE for an old head stops it again', async () => {
  const o = await decide({ prs: [merged()], comments: { 5: [[safe(HEAD)], ['later', safe(OLD)]] }, commits: squash }, M);
  assert.match(o.failed, /stale SAFE/);
});

test('a direct push with no PR stops the deploy', async () => {
  const o = await decide({ prs: [], commits: { [R]: { tree: 'T9', parents: [BASE] }, [BASE]: { tree: 'T0', parents: [] } } }, R);
  assert.match(o.failed, /PR: none\. Head: eeeeeeeeeeee\. Missing: no merged PR has eeeeeeeeeeee as its merge commit/);
});

test('an open PR that only contains the commit (a branch dispatch) does not count', async () => {
  const open = { number: 6, merged_at: null, merge_commit_sha: null, contains: [R], head: { sha: R }, labels: [{ name: 'safe-to-deploy' }] };
  const o = await decide({ prs: [open], comments: { 6: [[safe(R)]] }, commits: { [R]: { tree: 'T9', parents: [BASE] }, [BASE]: { tree: 'T0', parents: [] } } }, R);
  assert.match(o.failed, /no merged PR has/);
});

// History for the revert cases: M0 (merge of SAFE PR #4) <- M (merge of PR #5, no SAFE) <- R (revert of M).
const revertWorld = (over = {}) => ({
  prs: [
    { number: 4, merged_at: 'x', merge_commit_sha: M0, head: { sha: OLD }, labels: [{ name: 'safe-to-deploy' }] },
    merged({ labels: [] }),
  ],
  comments: { 4: [[safe(OLD)]], 5: [['oops, merged without SAFE']] },
  commits: { [R]: { tree: 'T0', parents: [M] }, [M]: { tree: 'T1', parents: [M0] }, [M0]: { tree: 'T0', parents: [BASE] }, [BASE]: { tree: 'Tb', parents: [] } },
  ...over,
});

test('a clean revert of the last deploy (direct push) deploys when the tree it restores was SAFE', async () => {
  const o = await decide(revertWorld(), R);
  assert.equal(o.failed, null);
  assert.match(o.summary, /restores exactly the tree of 111111111111, the merge of PR #4/);
});

test('a clean revert that restores a tree that was never SAFE stops the deploy', async () => {
  const o = await decide(revertWorld({ comments: { 4: [['no verdict']], 5: [['x']] } }), R);
  assert.match(o.failed, /Missing: no merged PR has eeeeeeeeeeee/);
});

test('a revert that does not restore the exact tree needs its own SAFE', async () => {
  const w = revertWorld();
  w.commits[R] = { tree: 'T0-plus-a-fix', parents: [M] };
  const o = await decide(w, R);
  assert.match(o.failed, /no merged PR has/);
});

test('a revert merged with a merge commit uses first parents only, never the PR side', async () => {
  const w = revertWorld();
  // R is a merge commit: first parent M, second parent SIDE. SIDE's parent has R's tree, but that path must not count.
  w.commits[R] = { tree: 'T7', parents: [M, SIDE] };
  w.commits[SIDE] = { tree: 'T6', parents: [M0] };
  w.commits[M0] = { tree: 'T7', parents: [BASE] };
  w.commits[M] = { tree: 'T1', parents: [OLD] };
  w.commits[OLD] = { tree: 'T5', parents: [BASE] };
  const o = await decide(w, R);
  assert.match(o.failed, /no merged PR has/);
  w.commits[OLD] = { tree: 'T7', parents: [BASE] };
  w.prs.push({ number: 3, merged_at: 'x', merge_commit_sha: OLD, head: { sha: SIDE }, labels: [{ name: 'safe-to-deploy' }] });
  w.comments[3] = [[safe(SIDE)]];
  assert.equal((await decide(w, R)).failed, null);
});

test('a merged PR whose merge commit is another sha does not count (only contains the deployed commit)', async () => {
  const other = merged({ merge_commit_sha: BASE, contains: [M] });
  const o = await decide({ prs: [other], comments: { 5: [[safe(HEAD)]] }, commits: squash }, M);
  assert.match(o.failed, /no merged PR has cccccccccccc as its merge commit/);
});

test('two merged PRs claiming one commit stop the deploy', async () => {
  const o = await decide({ prs: [merged(), merged({ number: 7 })], comments: { 5: [[safe(HEAD)]], 7: [[safe(HEAD)]] }, commits: squash }, M);
  assert.match(o.failed, /2 merged PRs claim cccccccccccc: #5, #7/);
});

test('an API error fails closed', async () => {
  const o = await decide({ fail: true }, M);
  assert.match(o.failed, /^Deploy stopped\. Commit: cccccccccccc\. Missing: the SAFE gate could not read GitHub \(403 Resource not accessible/);
});
