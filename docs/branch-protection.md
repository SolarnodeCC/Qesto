# Branch protection — required checks

Some gates in this repo cannot be closed by committing code: they are GitHub
repository settings. The **published ruleset** (what Settings must match, what is
verified vs open) lives in:

→ [`knowledge-base/operations/deployment/GITHUB_BRANCH_PROTECTION.md`](../knowledge-base/operations/deployment/GITHUB_BRANCH_PROTECTION.md)
(DD-31 / #903, DD-02 / #875)

This page keeps the jankurai-specific prerequisite analysis for making
**`jankurai audit`** a required check.

## Current verified state (2026-12-22)

| Fact | Value |
|---|---|
| `main.protected` | `true` (GitHub branches API) |
| Rule detail / required contexts | Not readable with the default integration token (`403`) — confirm in UI |
| CODEOWNERS | Present; blocks merges only if “Require review from Code Owners” is on |

Do **not** claim branch protection is disabled. That stale sentence caused DD-31.

## Required CI contexts to register (#875)

Register these **after** confirming they appear on PR checks (exact `name:`):

1. `quality-gates · audit` (`ci.yml`)
2. `analyze · javascript-typescript` (`codeql.yml`)
3. `supply-chain security` (`jankurai.yml`)

Optional later: Playwright workflow check name as shown in the Checks UI.

There is no job named `test` in current workflows — do not add that phantom
context.

## Jankurai ratchet must block a PR (issue #612)

`agent/audit-policy.toml` declares `block_on_witness = true`. For that to mean
anything, the audit has to run *before* merge and its failure has to block.

| Step | Where | Status |
|---|---|---|
| 1. Run the ratchet audit on pull requests | `.github/workflows/jankurai.yml` | **Done** — the workflow has a `pull_request: branches: [main]` trigger |
| 2. Make the lane a required status check | GitHub → Settings → Branches / Rules → `main` → add **`jankurai audit`** | **Not done — and must not be done yet** (see below) |
| 3. Prove it blocks | Open a deliberately regressing PR; confirm the check turns red **on the PR** and merge is blocked | **Blocked on step 2** |

Until step 2 is configured by someone with admin rights on the repository, a PR
that adds a new hard cap or drops the score can still merge; the audit will only
report it afterwards. Step 1 removed the structural impossibility, not the gap.

### Step 2 cannot be enabled as the policy stands

Verified on 2026-08-25 against a clean checkout of `main`, and re-checked against
the faithful 1.7.6 baseline from #614 (2026-12-22 CI on `078f649`):

```
$ jankurai audit . --mode ratchet --baseline target/jankurai/accepted-baseline.json
score=60 raw=80 caps=14 findings=80
Error: audit conformance blocked in ratchet mode: blockers=…
```

The *ratchet* comparison itself can pass (no new caps / no new hard findings /
non-negative score delta). What fails is the **absolute floor / conformance
gate**: `minimum_score = 85` in `agent/audit-policy.toml` against an actual score
of 60. Making this lane a required check today would therefore block *every*
pull request, including ones that improve the score, because the gate is
unconditional rather than differential.

So step 2 has a prerequisite. Pick one before enabling it:

1. **Split the gate (recommended).** Make the required check assert only the
   ratchet delta — no new caps, no new hard findings, `score_delta >= 0` — and
   keep the score-85 floor as a separate advisory lane. This gates regressions
   from day one, which is what #612 actually asks for, without demanding the
   repo be finished first.
2. **Lower `minimum_score` to the current score** and raise it as remediation
   lands, so the floor ratchets upward with the repo.
3. **Reach 85 first**, then enable. This leaves the gap open for as long as
   remediation takes — several caps are blocked on upstream detector fixes
   (#691), so this is the slowest path.

Whichever is chosen, note that `minimum_score = 85` is documented in the policy
as aspirational. It is not a description of the repo's current state, and
treating it as an enforcement threshold is what makes the gate unusable.

### Verifying step 3

```bash
jankurai audit . --mode ratchet \
  --baseline target/jankurai/accepted-baseline.json \
  --json target/jankurai/repo-score.json
```

The advisory lanes in `jankurai.yml` (`proofbind`, `copy-code`, `security`,
`db-migration-analyze`, `ux-qa`) carry `continue-on-error: true` deliberately
while the repo sits below the aspirational `minimum_score = 85` floor. Dropping
those flags before remediation reaches the floor would turn the workflow red on
every run and block all merges, so they are re-tightened *after* the score
clears the floor, not before — tracked in #688 and #613.


## The jankurai lane has failing steps hidden by `continue-on-error`

Before making **`jankurai audit`** a required check, know what is currently red
inside it. The job can report success only because several steps carry
`continue-on-error: true`. Verified 2026-08-25 by running each step against a
clean `origin/main` worktree (re-validate after large jankurai upgrades):

| Step | Failure | Cause | Ours? |
|---|---|---|---|
| `security` | `security lane blocked by required tool evidence: gitleaks, npm` | The lane wants tool-evidence artifacts the workflow never produces. A **security** lane that cannot run is the most consequential. | Pre-existing |
| `db-migration-analyze` | `error: unexpected argument '--json' found` | Workflow invokes `jankurai migrate . --analyze --json …`, but the CLI signature is `jankurai migrate --analyze <REPO>` — it takes no `--json`. | Pre-existing |
| `ux-qa` | `Cannot find module packages/ux-qa/dist/cli.js` | `jankurai ux audit` shells out to a local CLI that is never built in CI. | Pre-existing |
| `proofbind` | `read ./<path>: No such file or directory` | Classifier reads every path in `--changed-from` without checking it still exists, so **any commit that deletes or renames a file** fails the step. | Upstream bug, triggered by any rename |

**Consequence for step 2 above:** making this lane required would turn every PR
red for reasons that have nothing to do with the PR. Fix or drop these steps
first, or scope the required check to the ratchet delta only, as recommended
above. Re-tightening the `continue-on-error` flags (tracked in #688 and #613) is
not just a policy decision — broken steps need repairing before the flags can
come off.
