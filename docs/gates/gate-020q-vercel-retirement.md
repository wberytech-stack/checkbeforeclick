# Gate 020Q: record Vercel's retirement (docs only)

Date: 2026-12-19. Branch `gate-020q-vercel-retirement`, from `master` at `bb2c7b2`. Draft PR into `master`. Docs-only gate under AGENTS.md section 19, opened at the founder's instruction on 2026-12-19.

Nothing was deployed. There is no code, dependency, migration, Azure, DNS or Supabase change.

**Status: retirement pending verification. Merge only after the check in "Merge condition" passes.**

## Goal

Record that Vercel is no longer part of CheckBeforeClick, so that:

- AGENTS.md section 20's "Transition rule while Vercel remains" can end (runbook `docs/azure/s9-cutover-runbook.md` section 7, first item);
- the S9 runbook no longer offers a rollback to Vercel that cannot happen;
- merges into `master` are no longer described as Vercel production deployments.

## What happened (founder-reported, 2026-12-19)

Not repository evidence (section 16); recorded as the founder reported it.

1. The founder deleted his Vercel account, then the Vercel team `checkbeforeclick` that owned the project.
2. The founder revoked the two keys that only Vercel held: the Vercel-scoped `ANTHROPIC_API_KEY` and the Inngest event key named `Vercel: checkbeforeclick`. Azure never used either (the Azure web app and worker use their own keys, Gate 006C P5b).

## Checks run by Claude Code (public, read-only)

| Time (UTC) | Check | Result |
| --- | --- | --- |
| 2026-12-19 05:54-06:08 | `curl -D - https://checkbeforeclick.com/` and `/api/healthz` | 307 to `/azure/welcome`; healthz 200 `{"status":"ok"}`; no Vercel headers. The apex A record is `20.175.198.217` (Azure) |
| 2026-12-19 05:54-06:08 (5 checks) | `curl -D - https://checkbeforeclick.vercel.app/` and `/api/healthz` | **Still served by Vercel**: `Server: Vercel`, `X-Vercel-Id`, 307 to `/login`; healthz 200 |
| 2026-12-19 | RDAP for `checkbeforeclick.com` | Registrar Cloudflare, Inc.; name servers `april` and `todd.ns.cloudflare.com`. The domain was never registered at Vercel |
| 2026-12-19 | `gh api .../rulesets/26909176` | No required status checks, so the `Vercel` commit status was never a merge requirement |

### Merge condition

Before merging, the founder (or an agent at his request) re-runs:

```
curl -sS -D - https://checkbeforeclick.vercel.app/api/healthz
```

It must no longer return the app (no `200 {"status":"ok"}` from `Server: Vercel`; a Vercel `404 DEPLOYMENT_NOT_FOUND` or a failure to connect passes). Record the result and time in this section before merging. If it still serves the app, the Vercel project still exists somewhere (another team or account) and this gate stays a draft.

## Dependency review (2026-12-19, read-only)

- **Live site:** served by Azure (`ca-cbc-azweb-cc-001`). The web image is built with `CBC_AZURE_ONLY_MODE=1`; its only Key Vault references are the three OIDC secrets; `scripts/azure-data/test-cleanstart-deployment-contract.mjs` rejects any `VERCEL`, `SUPABASE` or `INNGEST` setting.
- **Repository:** no `vercel.json`; no workflow uses Vercel (`azure-deploy.yml` mentions it in a comment only); no GitHub secret or variable is Vercel's.
- **CI:** ruleset `26909176` requires one approval and no status checks. Branch protection is off.
- **DNS and domain:** at Cloudflare, pointing at Azure; no `_vercel` record.

## Changed files

| File | Change |
| --- | --- |
| `docs/gates/gate-020q-vercel-retirement.md` | New: this record |
| `AGENTS.md` | Section 20: the "Transition rule while Vercel remains" is replaced by a dated retirement note (founder amendment under section 19, effective on merge) |
| `docs/azure/s9-cutover-runbook.md` | Section 5 item 4 and section 6: the Vercel rollback no longer exists; rollback is now to the previous Azure revision or image. Section 7: the Vercel item points here |
| `docs/ENVIRONMENTS.md` | A banner: the Vercel sections are historical |
| `README.md` | The create-next-app "Deploy on Vercel" section is removed |
| `.agents/state.yaml` | One `unverified` entry recording this gate and the pending check |

## Out of scope (left for later gates or the founder)

- Code comments and files that mention Vercel: `next.config.ts`, `scripts/azure-hosting/test-hosting-safety.ts`, `.gitignore` (`.vercel`), `public/vercel.svg`. Not docs, so not in a docs-only gate. None affects the Azure build.
- The `vercel-production` branch, and PR #66 (R3 Vercel isolation record), which this gate makes moot. Deleting branches and closing PRs are founder-only (section 6.3).
- `.agents/claude-handoff.yaml`: not updated here, because draft PR #92 rewrites it; updating it in both would conflict. This report stands in for it at this checkpoint.
- Cleanups outside the repository, all founder actions:
  1. Uninstall the Vercel GitHub App from the `wberytech-stack` account (it posted Preview deployments as late as 2026-12-19 05:36 UTC).
  2. Remove the `*.vercel.app` Site URL and redirect URLs from Supabase Auth in `qnjqwmcsfpmpnvlnomat` and `zgxmvpbvvakpsnzcymsf`. Once Vercel releases the name `checkbeforeclick.vercel.app`, someone else could claim it while Supabase still sends sign-ins there. The founder is handling this himself.
  3. Delete the GitHub environments `Production` and `Preview` (Vercel's deployment history). Keep `azure-production`, `azure-staging` and `cbc-agent`.
- Retiring Supabase (runbook section 7, its own gate). Read-only finding on 2026-12-19: neither Azure image uses Supabase, but the legacy staging app `ca-cbc-web-stg-cc-001` (protected) does, with the staging project.
