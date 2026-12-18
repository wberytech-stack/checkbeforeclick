# Gate 020D: reconcile .agents/state.yaml with the repository (docs only)

**Goal.** Bring `.agents/state.yaml` up to date with `origin/master` at `5fe83b0` (2026-12-17). Every changed claim cites a commit, gate document or file, with `verified_at: 2026-12-17` (AGENTS.md sections 1 and 16).

**Requested by.** The founder, 2026-12-17: "Start gate 020D: docs-only reconciliation of .agents/state.yaml with the repository, citing evidence for each claim." The founder then decided:

- "Keep schema_version 4";
- "Only gate branches; leave out Dependabot's PRs";
- "Yes, run the read-only Dependabot alert count".

**Changed files.**

- `.agents/state.yaml`
- `docs/gates/gate-020d-state-reconciliation.md` (this document)
- `.agents/claude-handoff.yaml`

No code, workflow, dependency, infrastructure or Azure change.

**Effect of merging.** Docs and state only. Vercel production follows `vercel-production` (founder-confirmed), so a merge is expected to create only a Preview deployment. The `state-reconcile` workflow's check runs on the merge and should pass (see Validation).

## Why the file was stale

The `state-reconcile` workflow (Gate 005E) runs its check on every push to `master`, and it succeeded on all 13 merges since `29e98c3`. But:

- its PR-writing job needs the repository variable `CBC_STATE_RECONCILE_PR == 'enabled'`, which is founder-only and not set;
- the reconciler only moves branches that are already listed in `unmerged_gate_branches` once they merge (`scripts/state-reconcile/reconcile.ts:143`). It never adds a new merge, so it reported `consistent` while 13 merges were missing.

## Changes, with evidence

| Section | Change | Evidence |
| --- | --- | --- |
| Header | Timezone note: UTC-05:00 from 2026-12-16 | `git log --format=%ci` of the new merges |
| `snapshot_date` | 2026-10-19 → 2026-12-17 | This gate |
| `repository.github_pr_metadata` | `unverified` → `verified`: `gh` works | `gh pr view`, `gh pr list` (GitHub evidence, labelled as such) |
| `merged_prs_on_master` | Added #43, #46, #48–#53 (gate 006C), #67 and #70 (020A), #68 and #69 (020B), #71 (020C) | Merge commits `1810aeb` … `5fe83b0` |
| `merged_branches_on_master` | Added the same 13 merges, each with its full merge SHA, both parents and branch head | `git log --first-parent 29e98c3..origin/master`. For every merge, the second parent equals the PR head, `merge-base --is-ancestor <head> origin/master` holds, and `git diff <head> <merge>` is empty |
| `unmerged_gate_branches`: 003R, 003S, 003U | Kept, with their 2026-10-16 date and a note that they cannot be re-verified | This clone lacks the commits `7ec9019`, `b192977` and `7973f0e`, and GitHub has no branch for 003S or 003U. 003R's GitHub head `f25a02b` is in `master`'s history |
| `unmerged_gate_branches`: 005B | Re-verified | `origin/gate-005b-agent-loop-smoke` = `a3971e7`, not in `master`'s history |
| `unmerged_gate_branches`: new | Added the 15 open gate PRs: #27, #28, #44, #45, #47, #54–#61, #64, #65 | `gh pr list`. None of the heads is in `master`'s history |
| `gates."006C"` | PRs #43–#53 are staging tooling. Its gate document says "Nothing here has run against staging" apart from checks I1–I8. `ca-cbc-web-stg-cc-001` now exists, but how it was deployed is unverified | `docs/gates/gate-006c-authenticated-staging-verification.md`; gate 020A what-if (Ignore list) |
| `gates."agent-framework"` | Section 20A added | `052a81b`, `97b7104`; `AGENTS.md:392` on `master` |
| `gates."020A"`, `"020B"`, `"020C"`, `"020D"` | Added. Live Azure facts are split into **agent-run** and **founder-run**, as their logs record them | The three gate documents and the three authorization records on `master` |
| `blockers` | `tls-unverified-on-master`: still true on `master`, now fixed in PR #58 and in `d43dc43`. `migration-004-not-applied` and `runtime-env-unset` are no longer true for `cbc_cleanstart` and Azure, but stay unverified for `cbc_prod` and Vercel. Added `azure-code-not-on-master` and `s9-cutover-gaps` | `master:src/server/db/postgres.ts:29`; `config.ts:98` on PR #58's branch and at `d43dc43`; gate 020A log; `docs/azure/s9-cutover-runbook.md` |
| `deferrals.postcss-alert` | 136 open Dependabot alerts (6 critical, 50 high, 70 medium, 10 low), 4 of them PostCSS | Read-only `gh api …/dependabot/alerts?state=open` at 2026-12-17 06:10 -05:00 (GitHub evidence) |
| `unverified` | The resolved PR-metadata and Dependabot items folded into one note. Added: the Vercel production source (founder-reported, consistent with the deployments API), how `ca-cbc-web-stg-cc-001` was deployed, and the Web Risk price per call | As stated in each item |
| `off_limits` | Unchanged | Not investigated (section 17) |

**Open PRs left out.** These were left out because their branch and title name no gate:

- #22 (Dependabot);
- #62 (`agent/strict-azure-scan-status-20261123`, based on PR #59's branch);
- #63 (`frontend/public-jade-homepage-20261128`);
- #66 (`docs-r3-vercel-isolation-record`).

Note: before writing, the agent had wrongly described #60 and #61 as non-gate PRs. Both have `gate-` branches and are included.

**Schema.** `schema_version` stays 4 (founder decision). No new top-level field was added. Two keys briefly added under `repository` while writing were removed, and their content moved into the gate notes. A `merged_by` field was also removed again. The new details use the fields the file already uses, such as `scope`, `note`, `azure_state`, `status`, `detail` and `evidence`.

**Format.** The file is in the reconciler's canonical rendering: `cli.ts --write` was run on a scratch copy and that copy adopted. A parse of both versions showed identical data.

## Validation

- **YAML:** parses. `schema_version` 4; 31 merged PRs, 32 merged branches, 19 unmerged branches, 37 gates, 10 blockers.
- **Reconciler:** `node scripts/state-reconcile/cli.ts --check` reports `"state": "consistent"`, no errors, exit 0.
- **Reconciler tests:** "Gate 005E state reconcile: 22 passed, 0 failed".
- **Orchestrator tests:** "Gate 005A orchestrator: 21 passed, 0 failed".
- **Cited SHAs:** 120 checked with `git cat-file -e`. All exist except `7ec9019`, `b192977` and `7973f0e`, which are already recorded as unverifiable from this clone.
- **Whitespace and secrets:** `git diff --check` clean; secret-pattern scan of the changed files found nothing.
- **Not run:** `npm run build` (docs and state only).

## Out of scope

- Enabling `CBC_STATE_RECONCILE_PR`.
- Changing the reconciler so it records new merges.
- Triaging or fixing Dependabot alerts (section 13).
- Any Azure, Vercel or database action.
- Closing or merging other PRs.
- `off_limits`.
