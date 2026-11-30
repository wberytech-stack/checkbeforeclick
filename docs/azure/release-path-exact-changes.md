# Exact release-path and governance changes for founder approval (NOT APPLIED)

Nothing here has been performed. Each item names who acts. It implements option R1 of `release-path-proposal.md`
(recommended) and gives the exact governance patch. No agent has Vercel, GitHub-settings or Azure access.

## A. Governance (founder-only; docs-only gate per AGENTS.md section 19)
* Exact patch: `docs/governance/proposed-amendment-agents-md.patch` (verified with `git apply --check -p0`; applies cleanly to the
  current `AGENTS.md`). It (1) adds a consistent exception clause to sections 6.3, 8 (first bullet) and 20 (what agents may do; credentials), and (2) appends section 20A, whose provenance rule is a founder-merged PR and whose item 7 excludes production resource groups unless named and approved.
* To adopt, in a new docs-only gate branch from master: `git apply -p0 docs/governance/proposed-amendment-agents-md.patch`,
  add the first authorization record under `docs/authorizations/` (scope, spend cap, expiry <= 30 days), review, merge.
* Not adopting it is fully workable (option C: operator-assistant model). Nothing in the Azure release path depends on adoption.

## B. Vercel: stop a `master` merge from publishing to Vercel production (R1)
Performed in the Vercel dashboard by the founder.
1. Create the branch Vercel will treat as production, pointing at the commit currently deployed
   (`<current-production-sha>` = the commit shown as Production in Vercel -> Deployments):
   `git push origin <current-production-sha>:refs/heads/vercel-production`
   (a new branch only; no force-push, no history rewrite).
2. Vercel project -> Settings -> Git -> **Production Branch**: change `master` to `vercel-production`. Save.
3. Verify before relying on it: merge a docs-only PR to `master`; the Vercel deployment it creates must be labelled
   **Preview**, and the Production deployment must still show `<current-production-sha>`.
4. Legacy releases from then on: founder fast-forwards `vercel-production` to the desired master commit
   (`git push origin <sha>:refs/heads/vercel-production`), which is the explicit, reviewed production publication.
5. Record the change in a docs-only gate (AGENTS.md section 20 transition rule stays in force; the merge statement can then
   say that no Vercel production deploy is expected).

Exact merge statements the founder can use (their own words are what count, AGENTS.md section 3):
* With B done and verified: "I approve merging PR #58, then PR #59. No Vercel production deployment is expected because the
  production branch is `vercel-production`."
* Without B: "I approve merging PR #58, then PR #59, acknowledging that this is a Vercel production deployment under section 20."

## C. Alternative if the dashboard change is not wanted (R3): repository config
A one-file PR (founder merge; that merge itself still deploys once):
```json
{ "git": { "deploymentEnabled": { "master": false } } }
```
saved as `vercel.json`. Remove it when Vercel is retired. Not recommended over B: it needs its own deploying merge.

## D. Azure staging deployment after merge (founder actions; unchanged workflow)
1. Repository variable `CBC_AZURE_DEPLOY_ENABLED=enabled`; `azure-staging` environment with the founder as required reviewer.
2. Dispatch `azure-deploy.yml` from `master`: `environment=staging`, `image_flavor=azure-native`, `commit=<40-hex merged SHA>`.
3. Approve the environment gate naming the image digest produced by the build step.
4. Run the acceptance sequence S0-S9 in `customer-acceptance-plan.md`.

## E. Rejected
Relaxing the `origin/master` reachability check in `azure-deploy.yml` (option R4): it removes the reviewed-code guarantee and
is deploy configuration (founder-only).
