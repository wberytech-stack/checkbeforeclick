# Gate 004F: Next.js 16.4.1 upgrade

- **Status:** draft PR into `gate-008b-azure-oidc-foundation`.
- **Base:** `gate-008b-azure-oidc-foundation` at `a4bd38c`, after #74, #75 and #76 were merged.
- **Approval:** On 2026-12-18 the founder approved, in their own words, "The Next.js 16.4.1 upgrade: install it and run the full tests and the Azure-only build". Section 13 requires this approval.
- **Source of the change list:** `docs/gates/gate-004e-dependency-triage.md` and the 020G checkpoint.

## Command

```
npm install --save-exact next@16.4.1 eslint-config-next@16.4.1
```

No `npm update`, no `npm audit fix`, and no overrides. Nothing else changes in `package.json`.

## Lockfile changes (all transitive from the two packages above)

| Package | Before | After |
|---|---|---|
| `next`, `@next/env`, `@next/swc-*` | 16.2.6 | 16.4.1 |
| `eslint-config-next`, `@next/eslint-plugin-next` | 16.2.6 | 16.4.1 |
| `sharp` and `@img/sharp-*` | 0.34.5 | 0.35.6 |
| `@img/sharp-libvips-*` | 1.2.4 | 1.3.5 |
| `@swc/helpers` | 0.5.15 | 0.5.23 |
| `postcss` (top level) | 8.5.15 | 8.5.23 |
| `next/node_modules/postcss` (nested) | 8.4.31 | removed, deduplicated to the top-level 8.5.23 |
| `nanoid` | 3.3.12 | 3.3.20 |
| `sharp/node_modules/semver` | 7.8.1 | 7.8.6 |
| `@img/sharp-freebsd-wasm32`, `@img/sharp-webcontainers-wasm32`, `@emnapi/runtime` (nested) | absent | 0.35.6 / 0.35.6 / 1.11.3 |

Deviations from the 020G prediction:
- `sharp` resolved to 0.35.6, not 0.35.5.
- npm deduplicated `postcss` instead of bumping the nested copy. This changes the top-level `postcss` from 8.5.15 to 8.5.23 and lifts the Gate 004D PostCSS deferral.
- `nanoid` also moved, within the same major version.

## npm audit (`--package-lock-only`, read-only)

| | Total | Critical | High | Moderate | `next` | `postcss` |
|---|---|---|---|---|---|---|
| Before | 51 | 3 | 19 | 29 | critical | high |
| After | 48 | 2 | 16 | 30 | moderate | none |

`next` 16.4.1 still falls in the range of 7 advisories, covering 16.0.0 to 16.4.4. Clearing them needs a later version, which would be a new founder decision under section 13.

## Validation (offline, Windows, Node 24)

- **CI test commands:** all 52 offline `node` and `tsc` commands from `.github/workflows/` were run before and after the upgrade, with identical results. 51 pass. `test-worker-job-iac.mjs` fails both before and after; this is the known local issue, and it passes in CI.
- **Excluded commands:**
  - the live staging probes (`staging-*.mjs`);
  - the Docker image tests;
  - `state-reconcile --write`.
- **`eslint .`:** identical before and after: 11 errors and 4 warnings, all pre-existing.
- **`CBC_AZURE_ONLY_MODE=1 npm run build`:** succeeded with `Next.js 16.4.1 (Turbopack)`, and `.next/standalone/server.js` was produced. See the note below.
- **Probes against the standalone server on 127.0.0.1** gave the same results as Gate 004E at `0c84667`:

  | Route | Status |
  |---|---|
  | `/azure` | 200 |
  | `/api/healthz` | 200 |
  | `/api/azure/session` | 200 |
  | `/api/azure/history` | 401 |
  | `GET /api/azure/scans/<uuid>` | 401 |
  | `POST /api/azure/scans` | 503, handler reached, no DB |
  | `POST /api/scan` | 404 |
  | `/_next/image` | 404 |
  | `/dashboard` | 404 |

### Build note: the Next.js "agent upgrade" check

Next 16.4.1 adds `experimental.agentUpgrade`, which defaults to `'security'`. `next build` queries the npm advisory API. When it detects an AI coding agent and the installed version is affected, it stops the first build with `SecurityFatalError` and asks the agent to run `next upgrade --agent=security`. A retry succeeds, because a receipt is written under `.next/cache/next-agentic-upgrade-retries`.

- The suggested upgrade was **not** run: that would be a dependency change outside this approval.
- According to `node_modules/next/dist/lib/upgrade/nudge.js`, the check stops only when an agent is detected. CI and the Docker build should therefore not stop. This is **not exercised**: the local Docker engine is unavailable, returning a 500 error.
- The check also makes a network call during the build. To disable it, the founder could set `experimental.agentUpgrade: false` in `next.config.ts`. That needs a separate decision and is not done here.

## Not exercised

- the Docker web and worker image builds, and `test-azure-web-container`/`test-standalone-origin` against an image;
- CI on this branch (it runs on push/PR);
- any Azure or staging deployment.

## Out of scope

- Merging and deploying.
- Building images.
- Upgrading past 16.4.1.
- Any other dependency.
