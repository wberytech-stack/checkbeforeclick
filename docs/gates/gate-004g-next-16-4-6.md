# Gate 004G: Next.js 16.4.6, closing the open Next.js advisories

- **Status:** draft PR into `gate-008b-azure-oidc-foundation`.
- **Base:** `gate-008b-azure-oidc-foundation` at `d192e52`, which already carries #78 (Next 16.4.1) and #79.
- **Approval:** On 2026-12-18 the founder, in their own words: "Next.js past 16.4.4: put the latest patch that closes the 7 open advisories on a draft PR into gate-008b, with tests, lint and the Azure-only build. Don't merge it." This is a section 13 dependency approval.
- **Why:** `next` 16.4.1 was inside 7 advisories that cover 16.0.0 to 16.4.4 (`docs/gates/gate-004f-next-16-4-1.md`).
  - Use-cache disclosure and poisoning (4 advisories).
  - SVG bypass in the image optimizer.
  - HttpOnly cookie exposure on Edge routes.
  - Cross-client response injection on self-hosted apps.

## Version choice

On 2026-12-18 the registry listed 16.4.5 and 16.4.6, then 16.5.0 to 16.5.3 (`latest` is 16.5.3). **16.4.6** is the latest patch in the 16.4 line, so it has no minor-version jump.

## Command

```
npm install --save-exact next@16.4.6
```

- `eslint-config-next` stays at 16.4.1: the brief names only Next.js, and 16.4.1 lint results are unchanged. Bringing it into lockstep would be a separate yes.
- No `npm update`, no `npm audit fix`, and no overrides.

## Lockfile changes

Only `next`, `@next/env` and the eight `@next/swc-*` platform packages change, from 16.4.1 to 16.4.6. Nothing else moves.

## npm audit (`--package-lock-only`, read-only)

| | Total | Critical | High | Moderate | `next` |
|---|---|---|---|---|---|
| 16.4.1 (`d192e52`) | 48 | 2 | 16 | 30 | moderate (7 advisories) |
| 16.4.6 | 47 | 2 | 16 | 29 | **none** |

## Validation (offline, Windows, Node 24)

- **CI test commands:** 52 offline `node`/`tsc` commands from `.github/workflows/`. 51 pass, identical to a clean checkout of `d192e52`. `test-worker-job-iac.mjs` fails on Windows in both: the template file has Windows line endings in a local checkout, and CI passes on Linux.
- **`eslint .`:** identical to `d192e52` (11 errors, 4 warnings, all pre-existing).
- **`CBC_AZURE_ONLY_MODE=1 npm run build`:** passes **on the first run**, `Next.js 16.4.6 (Turbopack)`. The 16.4.1 "affected version" agent stop no longer fires, because 16.4.6 is not affected.
- **Probes on the standalone server (127.0.0.1)** match 004E and 004F:

  | Route | Status |
  |---|---|
  | `/azure` | 200 |
  | `/api/healthz` | 200 |
  | `/api/azure/session` | 200 |
  | `/api/azure/history` | 401 |
  | `GET /api/azure/scans/<uuid>` | 401 |
  | `POST /api/azure/scans` | 503 |
  | `POST /api/scan` | 404 |
  | `/_next/image` | 404 |
  | `/dashboard` | 404 |

## Not exercised

- Docker image builds (the local Docker engine returns 500).
- CI on this branch.
- Any deployment.

## Out of scope

- Merging and image builds.
- `eslint-config-next`.
- Moving to 16.5.x.
