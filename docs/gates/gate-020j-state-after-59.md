# Gate 020J: state.yaml after the #59 merge

- **Status:** draft PR into `master`.
- **Base:** `master` at `9710db2`.
- **Approval:** On 2026-12-18 the founder said, in their own words (relayed from the founder's other session): "Yes, fix the state file". This was in answer to the offer to open a state-correction draft PR from `master`.
- **Scope:** docs only. Changes `.agents/state.yaml`, `.agents/claude-handoff.yaml` and this document; no code.

## Problem

The `state-reconcile` workflow failed on both pushes to `master`: for `0645f0e` (#59) and for `9710db2` (#77). It reported:

> unmerged "gate-008b-azure-oidc-foundation": 1850627 is in master but no merge commit on master's first-parent history merges it (fast-forward, squash or indirect merge); ambiguous

`state.yaml` recorded the branch at `1850627`. #59 merged the branch at its later head, `abd5e5f`: merge commit `0645f0e`, parents `89ac59d` and `abd5e5f`. The reconciler only accepts a first-parent merge whose second parent equals the recorded commit, so it fails closed. This is section 1 of the constitution: the repository wins, and the discrepancy is corrected in a gate with evidence.

## Change

1. **`gate-008b-azure-oidc-foundation`:** the recorded commit was changed from `1850627` to `abd5e5f`. Then `scripts/state-reconcile/cli.ts --write` moved the entry to `merged_branches_on_master` itself, with merge commit `0645f0e`.
2. **`gate-008a-azure-data-plane`:** the entry stays under unmerged branches, because the branch is not an ancestor of `master`. It now records that #58 was closed as superseded on 2026-12-18. `8641e3b`'s only file is byte-identical on `master`.
3. **`merged_prs_on_master`:** added #72 (`89ac59d`), #59 (`0645f0e`, merged with `--admin` past the one-approval ruleset at the founder's explicit instruction, Vercel preview build only) and #77 (`9710db2`).
4. **Blockers:**
   - `azure-code-not-on-master`: the code is now on `master`. The live images are still from `d43dc43` until the founder rebuilds them.
   - `s9-cutover-gaps`: G1, G2 and the worker gap are addressed on `master`, but not yet exercised against a real what-if.
5. **Formatting:** the reconciler's `--write` rewrote the file in its canonical format.

## Validation

- `node scripts/state-reconcile/cli.ts --check`: `"state": "consistent"`.
- `test-reconcile.ts`: 22 passed, 0 failed.
- `test-orchestrator.ts`: 21 passed, 0 failed.
- `.agents/state.yaml` and `.agents/claude-handoff.yaml` parse as YAML.

## Findings, not changed here

- PR #62 is still open, with base `gate-008b-azure-oidc-foundation`; that branch is now merged into `master`. Deciding its fate is the founder's call.
- The S9 runbook does not yet cite `--component web-cutover` or `--component worker-image-update`.

## Out of scope

- Any merge or close.
- Image builds and deployments.
- Azure and DNS.
