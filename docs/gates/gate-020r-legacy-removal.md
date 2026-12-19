# Gate 020R: remove the legacy Supabase, Inngest and Vercel app

Date: 2026-12-19. Branch `gate-020r-legacy-removal`, from `master` at `bb2c7b2`. Draft PR into `master`. Started by the founder on 2026-12-19 ("clean everything from old technology ie vercel, supabase, inngest"). Dependency changes approved by the founder the same day (AGENTS.md section 13): remove `@supabase/ssr`, `@supabase/supabase-js` and `inngest`; add `yaml` 2.9.0 as a devDependency; then (second approval, "4") remove the packages left unused by the removal.

Nothing was deployed. There is no migration and no Azure action. The live images are unchanged until the founder rebuilds and redeploys.

## Why

`checkbeforeclick.com` is served by the Azure web app (`CBC_AZURE_ONLY_MODE=1`), and the scan worker runs as an Azure Container Apps job. Neither uses Supabase, Inngest or Vercel (read-only review, 2026-12-19). The founder deleted both Supabase projects (`qnjqwmcsfpmpnvlnomat`, `zgxmvpbvvakpsnzcymsf`) on 2026-12-19 and the Vercel team. The legacy app in this repository can no longer run anywhere, and in the Azure image every legacy route was already denied by the proxy allowlist.

## Removed

| Area | Files |
| --- | --- |
| Legacy pages and routes | `app/(auth)/`, `app/(dashboard)/`, `app/api/auth/login`, `app/api/inngest`, `app/api/scan/`, `app/auth/signout` |
| Legacy libraries | `inngest/`, `lib/` (`supabase`, `data`, `scan`, `security`, `utils`), `components/`, `components.json`, `types/` |
| Legacy image and hosting | `Dockerfile`; `infra/azure/hosting/main.bicep`, `main.parameters.json`, `modules/web-app.bicep`, `staging-app.bicep` |
| Legacy workflows | `azure-deploy.yml` (deployed only the legacy image; its Azure-native mode only built and smoke-tested, which `azure-oidc-validate` already does), `staging-verify.yml`, `staging-auth-journeys.yml` |
| Legacy scripts | `scripts/azure-hosting/` staging guard, integration, auth-journey, smoke and founder bootstrap scripts and fixture; `scripts/audit/export-supabase-baseline.ps1` |
| create-next-app leftovers | `public/*.svg` (none referenced); `public/.gitkeep` keeps the folder that `Dockerfile.azure-web` copies |
| Dependencies | `@supabase/ssr`, `@supabase/supabase-js`, `inngest` (179 packages leave the tree); then the nine packages nothing references any more: `@anthropic-ai/sdk`, `@base-ui/react`, `class-variance-authority`, `clsx`, `next-themes`, `resend`, `sonner`, `stripe`, `tailwind-merge` (23 more packages leave). Kept: `lucide-react` (Azure pages), `shadcn` and `tw-animate-css` (imported by `app/globals.css`) |

## Changed

- `proxy.ts`: the Azure allowlist now applies unconditionally; the Supabase session branch is gone. The matcher is unchanged.
- `app/page.tsx`: always redirects to `/azure/welcome` (relative Location, as before).
- `scripts/azure-hosting/test-hosting-safety.ts`: reduced from 747 lines of legacy-hosting checks to the Azure ones (images, `.dockerignore`, app wiring, Bicep, workflows), plus new guards that no Supabase, Inngest or Vercel package, import, workflow setting or Bicep setting comes back.
- `.github/workflows/azure-oidc-validate.yml`: step names and a comment no longer mention `azure-deploy` or legacy flavors.
- `next.config.ts`, `.gitignore`: legacy comments and ignore entries removed.
- `package.json`: `yaml` 2.9.0 added as a devDependency. It was only present through `inngest`, yet `scripts/state-reconcile` and `scripts/orchestrator` (and `state-reconcile.yml`) load it.

Kept on purpose: `src/server/scan/` and `scripts/validate-*.ts` (PostgreSQL, used by `validate-data-plane-db.ts`); `infra/db/migrations/` (never edited, section 9); `CBC_AZURE_ONLY_MODE` (the image and IaC contracts set and check it).

## Validation (offline, Windows checkout)

| Command | Result |
| --- | --- |
| `tsc --noEmit -p tsconfig.json` | clean |
| `eslint .` | 0 errors, 2 warnings, both already on `master` (`app/azure/page.tsx:135`, `src/server/db/postgres.ts:17`) |
| `CBC_AZURE_ONLY_MODE=1 npm run build` (re-run after the second dependency removal: tsc clean, eslint 0 errors, 47 of 48 suites as below) | passes. Routes: `/`, `/azure`, `/azure/welcome`, `/auth/azure/*`, `/auth/callback`, `/api/azure/*`, `/api/healthz` |
| Standalone server on loopback | `/` 307 `Location: /azure/welcome`; `/api/healthz` and `/azure/welcome` 200; `/login`, `/dashboard`, `/api/scan`, `/api/inngest`, `/auth/signout`, `/_next/image` 404 |
| Every `node` test step in `azure-oidc-validate`, `data-plane-validate` and `state-reconcile` (48) | 47 pass, including `test-hosting-safety.ts` 46/0, `test-reconcile.ts` 22/0, `test-orchestrator.ts` 21/0 |
| `test-worker-job-iac.mjs` | fails only on this CRLF checkout (`core.autocrlf=true`); passes 44/25 on LF copies of the same, unchanged files, as CI checks out |

## Not exercised

- `test-azure-web-container.mjs` and `test-standalone-origin.mjs` (Docker was not running) and `run-disposable-db.sh`. CI runs them.

## Out of scope

- Docs: Gate 020Q (PR #94) retires the legacy documentation.
- Azure resources of the legacy stack (the legacy staging app `ca-cbc-web-stg-cc-001`, legacy Key Vault secrets, the `cbc-web` ACR repository): founder-only (sections 20 and 20A item 4).
