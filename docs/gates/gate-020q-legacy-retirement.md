# Gate 020Q: retire the legacy stack (Vercel, Supabase, Inngest), docs only

Date: 2026-12-19. Branch `gate-020q-vercel-retirement`, from `master` at `bb2c7b2`. Draft PR #94 into `master`. Docs-only gate under AGENTS.md section 19, opened at the founder's instruction on 2026-12-19 and widened the same day ("clean everything from old technology ie vercel, supabase, inngest ... I need the doc to be updated"). The founder chose to **delete** the legacy documents rather than archive them.

The code removal is the companion Gate 020R (PR #95). Nothing was deployed. There is no code, dependency, migration, Azure or DNS change in this gate.

**Status: Vercel's retirement is pending verification. Merge only after the check in "Merge condition" passes.**

## Goal

Record that CheckBeforeClick runs only on Azure, so that:

- AGENTS.md section 20's "Transition rule while Vercel remains" ends (runbook section 7, first item), and section 12 no longer describes a live Supabase path;
- the S9 runbook no longer offers a rollback to Vercel that cannot happen;
- documents that describe the legacy stack as current are removed.

## What happened on 2026-12-19

### Founder-reported (not repository evidence, section 16)

1. The founder deleted his Vercel account, then the Vercel team `checkbeforeclick` that owned the project.
2. The founder revoked the two keys that only Vercel held: the Vercel-scoped `ANTHROPIC_API_KEY` and the Inngest event key `Vercel: checkbeforeclick`. Azure never used either.

### Done by Claude Code at the founder's explicit request

| Action | Target | Result |
| --- | --- | --- |
| `supabase projects delete --yes` (name checked against the ref first) | `zgxmvpbvvakpsnzcymsf` (`checkbeforeclick-staging`), then `qnjqwmcsfpmpnvlnomat` (`checkbeforeclick`) | Both deleted, irreversibly, without export (founder's choice: demo data only). Supabase's own backups went with them. The unrelated project `Sikuna` is untouched |
| `gh pr close` with a comment | #66, #47, #54, #56, #57 (legacy Vercel and Gate 006C staging work) | Closed; branches kept |
| `gh api -X DELETE .../environments/{Preview,Production}` | GitHub environments created by Vercel | Deleted. Left: `azure-production`, `azure-staging`, `cbc-agent` |
| `gh variable delete` | `CBC_{PROD,STG}_NEXT_PUBLIC_SUPABASE_{URL,ANON_KEY}` (public values only) | Deleted. Left: `CBC_AZURE_DEPLOY_ENABLED`, `CBC_{PROD,STG}_NEXT_PUBLIC_APP_URL` |
| `gh api -X DELETE .../git/refs/heads/...` | `vercel-production` (`c8c4d6b`), `docs-r3-vercel-isolation-record` (`d87c498`), `feat/supabase-auth-rebuild` (`77af440`), `feat/clerk-auth` (`4e0342a`) | Deleted. The first and last two had no PR; their SHAs are recorded here |

### Public checks (read-only)

| Time (UTC) | Check | Result |
| --- | --- | --- |
| 05:54-06:08 | `curl -D - https://checkbeforeclick.com/` and `/api/healthz` | 307 to `/azure/welcome`; healthz 200 `{"status":"ok"}`; Azure (`20.175.198.217`), no Vercel headers |
| 05:54-06:08 (5 checks) | `curl -D - https://checkbeforeclick.vercel.app/api/healthz` | **Still served by Vercel** (`Server: Vercel`, 200) |
| ~06:15 | PR #94's checks | Vercel's GitHub app started a new deployment of the branch ("Vercel is deploying your app"): the Vercel project still existed then |
| 2026-12-19 | RDAP for `checkbeforeclick.com` | Registrar Cloudflare, Inc.; Cloudflare name servers. Never registered at Vercel |
| 2026-12-19 | Ruleset `26909176` | No required status checks |

### Merge condition

Before merging, re-run:

```
curl -sS -D - https://checkbeforeclick.vercel.app/api/healthz
```

It must no longer return the app (a Vercel `404 DEPLOYMENT_NOT_FOUND` or a failure to connect passes), and a push must no longer produce a `Vercel` check. Record the result and time here. Otherwise the project still exists under another Vercel team or account, and this gate stays a draft.

## Dependency review (read-only, 2026-12-19)

- **Web app** `ca-cbc-azweb-cc-001`: built with `CBC_AZURE_ONLY_MODE=1`; only OIDC Key Vault references; `test-cleanstart-deployment-contract.mjs` rejects legacy settings.
- **Worker** `caj-cbc-urlworker-cc-001`: compiles only `src/server/db`, `src/server/workers` and its entrypoint; settings are the Azure database URL, two identity IDs, the Web Risk key and caps. No Supabase or Inngest code path.
- **Database** `cbc_cleanstart`: no Supabase data was ever imported (founder decision, Gate 008B).
- **Still legacy on Azure (founder-only removal, sections 20 and 20A item 4):** the legacy staging app `ca-cbc-web-stg-cc-001` (protected; it used the now-deleted staging Supabase project and no longer works) and six Key Vault secrets: `cbc-stg-inngest-event-key`, `cbc-stg-inngest-signing-key`, `cbc-stg-supabase-service-role-key`, `cbc-prod-inngest-event-key`, `cbc-prod-inngest-signing-key`, `cbc-prod-supabase-service-role-key`. **Keep `cbc-shared-google-web-risk-api-key`:** the live worker uses it (`webRiskSecretName` in `infra/azure/cleanstart/cutover-profile.json`). The ACR repository `cbc-web` holds only legacy images.

## Changed files

| File | Change |
| --- | --- |
| `docs/gates/gate-020q-legacy-retirement.md` | New: this record |
| `AGENTS.md` | Section 12 becomes "Retired legacy stack" (do not reintroduce Supabase, Inngest or Vercel without a gate). Section 20: the Vercel transition rule is replaced by a dated retirement note. Founder amendment under section 19, effective on merge |
| `docs/azure/s9-cutover-runbook.md` | Section 6: the Vercel rollback no longer exists; rollback is to the previous Azure revision or image digest. Section 5 item 4 and section 7 point here |
| `README.md` | "Deploy on Vercel" replaced by a short Azure note |
| `.agents/state.yaml` | One `unverified` entry for this gate |
| 28 documents deleted | Listed below |

### Deleted documents (founder's choice; recoverable from `master` at `bb2c7b2`)

- Environment and audit docs of the legacy stack: `docs/ENVIRONMENTS.md`, `docs/audit/phase-0-current-state.md`, `docs/azure/audits/latest-azure-state-audit.md`, `docs/azure/gate-003-accelerated-azure-migration-strategy.md`, `docs/handoffs/latest-mcp-handoff.md`.
- Vercel release path: `docs/azure/release-path-proposal.md`, `docs/azure/release-path-exact-changes.md`.
- Legacy runtime wiring (Supabase routes and Inngest): `docs/gates/gate-003e-runtime-integration-discovery.md`, `gate-003e-runtime-integration-plan.md`, `gate-003i-…`, `gate-003j-…`, `gate-003k-…`, `gate-003o-…`, `gate-003q-…`, `gate-003r-…`, `gate-003t-…`.
- Legacy hosting of the Supabase app on Azure: `docs/gates/gate-006a-…`, `gate-006b-…`, all nine `gate-006c-…` documents and `docs/gates/sql/gate-006c-staging-test-scan-cleanup.sql`.

Kept on purpose: Azure-era gates (008, 020), governance (005, 009, `docs/governance/`, applied in Gate 020A), database design and validation that the live schema still rests on (`docs/azure/gate-002-*`, `gate-003-runtime-role-*`, `gate-003b/c/d`, gates 003f/g/h/l/m/n/p), `docs/azure/operator-checklist.md` (cited by `scripts/azure-hosting/inventory-readonly.ps1`) and `docs/azure/founder-authorization-R2-R3.md` (its R2 Azure budget item is still open). Some kept records still link to deleted documents; those links are historical.

## Out of scope (founder actions)

1. Make Vercel actually go away (see Merge condition), then uninstall the Vercel GitHub App from `wberytech-stack`.
2. Inngest: delete the CheckBeforeClick app and its remaining keys in the Inngest dashboard.
3. Azure: delete `ca-cbc-web-stg-cc-001`, the six legacy Key Vault secrets and the `cbc-web` ACR repository, after confirming nothing else references them.
4. Closing #45 and #55 (Gate 007A rate limiting on the legacy stack) or porting their ideas.
