# Gate 020C: S9 cutover runbook and the next Azure operating authorization (docs only)

**Goal.** Prepare, in writing only, the S9 cutover that points `checkbeforeclick.com` at the Azure web app `ca-cbc-azweb-cc-001`:

- a founder-run runbook, `docs/azure/s9-cutover-runbook.md`;
- a draft authorization record, `docs/authorizations/2026-12-17-azure-cutover.md`, to replace `docs/authorizations/2026-12-16-azure-staging.md` (record 1, which expires 2026-12-30).

**Requested by.** The founder, 2026-12-17, who chose the number 020C and set the scope: "Split state.yaml into its own small gate", "Leave Entra out of the record; I'll make the redirect change myself as a runbook step", "Leave spend cap and expiry as marked placeholders. Go ahead and write it."

**Changed files.**

- `docs/gates/gate-020c-cutover-docs.md` (this document)
- `docs/azure/s9-cutover-runbook.md`
- `docs/authorizations/2026-12-17-azure-cutover.md`
- `.agents/claude-handoff.yaml`

No code, workflow, dependency, infrastructure, database or `.agents/state.yaml` change.

**Effect of merging.** Docs only. Vercel production follows the `vercel-production` branch (founder-confirmed 2026-12-17; the merges of PRs #69 and #70 created only Preview deployments, and the latest Production deployment is still `c8c4d6b` from 2026-10-29), so a merge is expected to create a Preview deployment only. Merging the record makes it effective (AGENTS.md section 20A item 1).

## Founder decisions recorded in this gate

| # | Decision | Effect |
| --- | --- | --- |
| 1 | Gate number 020C | Continues the 020 series of Azure operating authorizations |
| 2 | `.agents/state.yaml` reconciliation is a separate small gate | Not changed here |
| 3 | Entra stays out of the record | The redirect URI change is a founder step in the runbook, in the External ID tenant, outside any record |
| 4 | Spend cap and expiry set by the founder, 2026-12-17: "Expiry: 2027-01-15. Monthly spend cap: CA$110", confirmed as "new spend above the ~CA$88 baseline" | Written into the record before merge. The cost estimates the founder reviewed (unverified; replaced by the S8 measured figure): with `minReplicas` 0, about CA$11-55 of new spend a month; with `minReplicas` 1, about CA$46-105 |
| 5 | The worker uses the Google Web Risk Lookup API | Confirmed from `src/server/workers/azureWebRiskLookup.ts` at `d43dc43`: `GET https://webrisk.googleapis.com/v1/uris:search`, one call per scan; per-call price unverified |

## Design notes

- **The record is narrower than its title suggests.** It permits read-only work, image builds from `master`, and a custom-domain binding made only through a template that passes what-if and a guard. Deployments, DNS, Entra, Key Vault values, role assignments, PostgreSQL and merges stay founder-only, as section 20A item 4 requires.
- **Record item 4 may not be usable by an agent in practice.** The custom-domain binding belongs in `azure-only-web.bicep`, the web app's own template. Deploying that template is close to a deployment of the app, which stays founder-only. If the fixed template cannot bind the domain without touching the revision, origin or scale, the founder runs step 4.3 alone, and item 4 goes unused.
- **The runbook names its own blockers.** Three gaps must be closed in code before S9 can run:
  - the guard refuses the web update the cutover needs;
  - a redeploy of `azure-only-web.bicep` would remove a custom domain bound outside the template;
  - the running images were built from PR #59, which is not on `master`.

  The runbook lists these as entry criteria instead of working around them.
- **Facts are cited.** Each fact about the live system cites the Gate 020A log on `master` or a planning document on PR #59's branch. Azure behaviour that could not be checked from the repository (for example, apex-domain managed certificates) is marked to be verified against current Azure documentation at the time.

## Validation

- `git diff --check` on the staged change.
- A search of the changed files for secret-like text (keys, tokens, passwords, connection strings): none.
- Every repository path the documents cite was checked to exist on `master` or on `gate-008b-azure-oidc-foundation`, whichever the text names.
- Not run: `npm run build` (docs-only change).

## Out of scope

- Any Azure, Entra, DNS, Vercel or database action.
- Fixing the guard or the web template.
- Merging PRs #58, #59 or #66.
- Retiring Vercel or Supabase.
- Amending the constitution.
- Deleting branches, or changing the repository ruleset.
- `.agents/state.yaml`.
- Correcting `docs/azure/FOUNDATION.md`.
