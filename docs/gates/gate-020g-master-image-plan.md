# Gate 020G: plan to serve images built from `master` (S9 runbook gap G3)

Date: 2026-12-17. Docs only. Branch `gate-020g-master-image-plan`, from `master` at `89ac59d`. **This plan authorizes nothing.** Every merge, close, image build, push and deployment below is founder-only (AGENTS.md sections 6.3, 8 and 20).

## Goal

Gap G3 of `docs/azure/s9-cutover-runbook.md`: the running Azure images were built from the unmerged branch `gate-008b-azure-oidc-foundation` at `d43dc43` (Gate 020A log). Runbook entry criterion 3 asks for PRs #58 and #59 to be merged, and for the images to be rebuilt from `master` and checked by digest. This gate records what to merge, in what order, and how to rebuild.

## Facts (checked 2026-12-17 with `git` and `gh`, no Azure access)

| # | Fact | Evidence |
| --- | --- | --- |
| F1 | **#59 contains everything in #58.** #58 (`gate-008a-azure-data-plane`, head `8641e3b`) has one commit that is not in `gate-008b` by ancestry. Its only change, `infra/db/migrations/008_scan_job_outbox.sql`, is byte-identical in `gate-008b` | `git rev-list origin/gate-008b..origin/gate-008a` = `8641e3b`; `git diff 8641e3b origin/gate-008b -- infra/db/migrations/008_scan_job_outbox.sql` is empty |
| F2 | **#59 into `master` conflicts in one file only**, `.agents/claude-handoff.yaml`. Merging #58 first makes no difference | `git merge-tree` of `master` with `gate-008b`, with and without a simulated #58 merge |
| F3 | #59 changes no `package.json` or `package-lock.json`. It adds migrations 005-011 as files (already applied to `cbc_cleanstart`; a merge applies nothing) | `git diff --name-only origin/master origin/gate-008b` |
| F4 | `gate-008b` is 32 commits behind `master` (Gates 020A-020D docs, AGENTS.md section 20A, `state.yaml`) | `git rev-list --count` |
| F5 | Since `d43dc43`, `gate-008b` changed the web image (`next.config.ts`, `proxy.ts`: PR #73, `/_next/image` closed). **No worker source changed** (`src/server/workers`, `src/server/db`, `Dockerfile.azure-worker`, `scripts/azure-data/azure-url-worker-main.ts`) | `git diff --stat d43dc43 origin/gate-008b` |
| F6 | Open draft PRs into `gate-008b`: #62 (scan-status payload check, 2 files, last updated 2026-11-23), #74 (triage doc), #75 (G2), #76 (G1) | `gh pr list` |
| F7 | Per `state.yaml` (founder-reported, not repository evidence), Vercel Production follows branch `vercel-production`, pinned at `c8c4d6b`; recent merges to `master` produced only Preview deployments. AGENTS.md section 20 still treats a merge into `master` as a Vercel production deployment, which the approval must acknowledge | `.agents/state.yaml` lines 816 and 779; AGENTS.md section 20 |
| F8 | The guard accepts only `Create` for the worker (`--component worker`). Redeploying the existing job with a new digest is a `Modify` and **will be refused**. #76 covers the web app only | `scripts/azure-data/check-cleanstart-whatif.mjs` on `gate-008b` |

## Order

**Phase A: finish `gate-008b`.** These merges go into a non-`master` branch: Vercel Preview only, no Azure effect.

1. Merge #74 (triage doc).
2. Merge #75 (G2, template custom domain).
3. Merge #76 (G1, guard cutover mode). It expects #75.
4. Decide #62: merge after its own review, or leave it out of the cutover.
5. Optional: the Next.js 16.4.1 upgrade (Gate 004E step 1), if approved, then merged here.
6. A new gate, **G4 `worker-image-update` guard mode** (F8), drafted and merged here. Needed only if the worker image is also rebuilt from `master`.

**Phase B: put the code on `master`.**

7. **#58: close it as superseded by #59 (F1).** The alternative is to merge it first, which is harmless (F2) but is one more merge to `master` to acknowledge.
8. **Resolve #59's single conflict (F2)** by merging `master` into `gate-008b`. The conflict is `.agents/claude-handoff.yaml`: take `master`'s version. This is a push to `gate-008b`, which needs your approval, or you can use GitHub's conflict editor.
9. **Mark #59 ready and merge it into `master`.** The approval must acknowledge Vercel (F7, section 20). Record the merge commit `<M>`.

**Phase C: images from `master`.** Founder-run; image pushes are section 20 actions.

10. Optionally first, a build-and-smoke run with no push: dispatch `azure-deploy.yml` with `image_flavor=azure-native` and `commit=<M>`.
11. Build at `<M>` from a clean checkout of `master`:
    ```
    az acr build -r crcbcprodcc001 -f Dockerfile.azure-web    -t cbc-azure-web:<M> .
    az acr build -r crcbcprodcc001 -f Dockerfile.azure-worker -t cbc-azure-worker:<M> .
    az acr repository show -n crcbcprodcc001 --image cbc-azure-web:<M>    --query digest -o tsv
    az acr repository show -n crcbcprodcc001 --image cbc-azure-worker:<M> --query digest -o tsv
    ```
    Record both digests in the gate log, under an authorization record in effect.
12. **Web: the new digest goes out with the cutover deployment** (runbook step 4.3). `--component web-cutover` accepts the image change together with the origin, replicas and domain. A separate image-only redeploy before the cutover would need yet another guard mode; this plan does not propose one.
13. **Worker:** what-if, then `--component worker-image-update` (step 6), then the founder deploys with the new digest. Since no worker source changed (F5), the founder may instead decide to keep `d43dc43` for the worker; entry criterion 3 would then need that decision recorded.

## Out of scope

- Any merge, close, push to a branch other than this one, image build or deployment.
- Changing the runbook; its entry criterion 3 is updated when the founder decides steps 7 and 13.
