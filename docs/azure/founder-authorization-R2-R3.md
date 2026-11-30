# Founder authorization sheet: R2 (budget) and R3 (Vercel isolation)

Nothing here has been executed. Both steps are founder-only (AGENTS.md sections 6.3, 20). The agent makes no change to Azure or Vercel. Approve each separately by replying with the exact phrase.

## R2. Azure budget (alerts only)
- **Effect:** creates a monthly Cost Management budget of CA$150 with email alerts. It never stops or limits spending and changes no resource or tier. Current recorded run rate is about CA$88 per 30-day month.
- **Alerts:** Actual 66.7% (CA$100), Actual 83.3% (CA$125), Forecasted 100% (CA$150).
- **Scope:** resource group `rg-cbc-prod-canadacentral-001` (or the subscription `62396a6e-7161-417b-b731-c2a51fed34d4` if you prefer to see legacy spend too).
- **How (portal, preferred):** Cost Management, Budgets, Add. Name `cbc-monthly-150`, monthly, amount 150, conditions as above, recipient your email.
- **How (CLI, unverified syntax):** the `az rest` call in `ordered-commands-20261129.md` section 0.
- **Verify:** the budget appears with three alert conditions; screenshot to the evidence folder.
- **Rollback:** delete the budget. No other effect.
- **Approval phrase:** `Authorize R2: create budget cbc-monthly-150 at CA$150/month with alerts at CA$100 and CA$125, alerts only, scope <resource group | subscription>.`

## R3. Vercel publication isolation
- **Why:** a merge to master is a Vercel production deploy while Vercel remains (AGENTS.md section 20). Merging #58 and #59 must not publish to production.
- **Effect:** (1) create branch `vercel-production` at the SHA currently deployed to Vercel production; (2) in Vercel project settings set Production Branch to `vercel-production`; (3) merge a docs-only change to master and confirm Vercel creates only a **Preview**, no new production deployment. Master then no longer publishes to production.
- **Exact steps and the repository-config alternative:** `release-path-exact-changes.md` (section C is the alternative if the dashboard change is not wanted).
- **Verify:** Vercel Deployments shows the docs-only merge as Preview; production deployment unchanged (same SHA, same time); screenshot.
- **Rollback:** set Production Branch back to master and delete `vercel-production`. Do this only if you intend master to publish again.
- **Approval phrase:** `Authorize R3: create vercel-production at <deployed production SHA>, set Production Branch to vercel-production, verify with a docs-only merge.`
- **Precondition for merge:** R3 verified before #58 and #59 are merged (R4).

## Not implied
No merge, deployment, live resource change, spending increase, migration, constitution amendment or paid provider call is authorized by this sheet. The pending Codex review of the final SHA (PR #59 comment 7264568406) is not re-requested.
