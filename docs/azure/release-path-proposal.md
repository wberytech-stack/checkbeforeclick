# Release path: Azure staging without unintended Vercel production publication (draft proposal)

Proposal only. It merges nothing, changes no deployment setting and publishes nothing.

## 1. The constraint chain (verified from the repository)
1. `azure-deploy.yml` refuses any commit not reachable from `origin/master` (step "Require the commit to be on origin/master"), runs only from `workflow_dispatch` on master, only when `CBC_AZURE_DEPLOY_ENABLED=enabled`, and in the protected `azure-staging` environment.
2. AGENTS.md section 20 (transition rule): until Vercel is retired, a merge into `master` is a Vercel production deployment, and the merge approval must acknowledge it.
3. So the Azure candidate (PR #59, 161 files, on top of PR #58's data plane; both open drafts, both currently reported `mergeable` but `blocked`) cannot reach Azure staging without a merge that would also publish to Vercel production.
4. What a Vercel production build of the merged code would expose: the new `/azure`, `/azure/welcome` pages and `/api/azure/*`, `/auth/azure/*` routes. Without Azure environment variables the APIs fail closed (503/denied), but the pages become publicly reachable on the Vercel domain, and `proxy.ts` changes touch the legacy middleware path. Not verified on a Vercel build; no Vercel access here.

## 2. Options

| Option | How | Pros | Cons / risk | Who acts |
| --- | --- | --- | --- | --- |
| **R1. Change the Vercel Production Branch** (recommended) | In the Vercel project settings, set Production Branch to a dedicated branch (for example `vercel-production`) so merges to `master` create Preview deployments only. Verify first with a trivial docs-only merge and the Vercel dashboard. Legacy production then updates only when the founder fast-forwards `vercel-production`. | No repo change, instantly reversible, keeps the deploy workflow's master-only safeguard intact | Vercel setting is outside the repo (needs founder); legacy production stops auto-updating until changed back or cut over | founder (dashboard) |
| R2. Accept an inert Vercel publication | Merge with explicit acknowledgement that Vercel production will publish the new routes, inert without env vars | Simplest | Public new pages on the legacy domain; unverified legacy-path regression risk | founder (merge approval naming Vercel) |
| R3. Config-in-repo block | A small PR adding `vercel.json` `git.deploymentEnabled` for `master: false` | Visible, reviewed | Its own merge still deploys once (identical code, low risk); freezes legacy like R1; adds config that must later be removed | founder (merge) |
| R4. Relax the deploy workflow to allow a non-master branch | Edit the master-reachability check | Avoids merging | **Rejected**: weakens the reviewed-code safeguard; deploy configuration is founder-only; sets a precedent |
| R5. Retire Vercel first | Record retirement in a docs-only gate, amend section 20 | Clean end state | Largest scope; not needed for staging |

## 3. Recommended sequence (all founder actions; none performed)
1. Founder sets the Vercel Production Branch to `vercel-production` (R1) and confirms in the dashboard that a docs-only change merged to `master` produces only a Preview.
2. Pre-merge gate on PR #58 then #59: Codex clean on the final SHA, CI green (`oidc`, `data-plane`, `compiled-iac`), `state.yaml` discrepancies reported, PRs #45 and #55 untouched, merge order #58 then #59 (PR #59 carries a temporary copy of the PG pool from #58; expect a trivial conflict or no-op).
3. Founder marks ready and merges with an explicit statement acknowledging section 20's Vercel transition rule (or, with R1, that no production deploy is expected).
4. Founder sets `CBC_AZURE_DEPLOY_ENABLED=enabled` and configures the `azure-staging` environment reviewer.
5. Founder dispatches `azure-deploy.yml` with `environment=staging`, `image_flavor=azure-native`, `commit=<merged SHA>`, and approves the environment gate naming the image digest from the S1 build.
6. Continue the staged acceptance matrix (008D section 6).

## 4. Rollback
- Vercel: re-point the Production Branch, or promote the previous production deployment in the dashboard.
- Azure: previous Container Apps revision or `minReplicas` 0 (see `staging-release-candidate.md`).
- Repository: revert commit on master (founder merge), never history rewrite.

## 5. What this proposal does not do
It does not verify Vercel behaviour (no access), does not merge PR #45/#55/#58/#59, does not touch deploy configuration, and does not assume the founder's choice among R1-R5.
