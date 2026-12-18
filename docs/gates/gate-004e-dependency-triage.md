# Gate 004E: Dependabot triage and remediation plan

**Status.** Triage recorded; remediation steps 2 and 1 started by the founder on 2026-12-17, in that order. Every dependency change is founder-only (AGENTS.md section 13). No `npm audit fix`, `npm update` or overrides.

**Requested by.** The founder, 2026-12-17: "Start a read-only Dependabot triage … Change nothing. Propose a gate number and a fix plan", then "Start gate 004E with steps 2 and 1, in that order. First, save this triage as docs/gates/gate-004e-dependency-triage.md on a new branch".

## 1. Method (read-only)

- Alerts: `gh api repos/wberytech-stack/checkbeforeclick/dependabot/alerts?state=open` on 2026-12-17. 136 open alerts: 6 critical, 50 high, 70 medium, 10 low (also recorded in `.agents/state.yaml`, Gate 020D). This triage covers the 56 critical and high alerts.
- **Lockfile:** `package.json` and `package-lock.json` are identical on `master` (`89ac59d`), at the Azure image commit `d43dc43` and at the Vercel Production commit `c8c4d6b`. So one analysis covers the Azure web app, the Azure worker and the old site on Vercel.
- **Dependency paths:** from the lockfile, I traced which top-level dependency pulls in each package.
- **App usage:** I grepped the app code for imports and for the Next features each advisory needs.
- **Images:** what each image contains comes from its Dockerfile at `d43dc43`.
  - `Dockerfile.azure-web` ships only Next's traced `standalone` output.
  - `Dockerfile.azure-worker` runs `npm ci --omit=dev`, so it installs **every production dependency**, but its compiled code imports only `pg` and its own modules.
- **Limit:** the built images were not inspected (no registry access was used). This is code-level analysis.

## 2. Findings by package (56 alerts)

| Package (installed) | Alerts | Comes in through | Reaches the running apps? |
| --- | --- | --- | --- |
| `next` 16.2.6 | 5 critical, 6 high | direct | **Yes, both web servers** (section 3) |
| `sharp` 0.34.5 (optional) | 3 high (fixed 0.35.5) | `next` | Probably, through Next's image optimizer on Azure |
| `proxy-addr` 2.0.7 | 1 critical (fixed 2.0.8) | `shadcn`, `inngest` (Express) | No. Next does not use it; installed in the worker image but never loaded |
| `@grpc/grpc-js` 1.14.4, `@opentelemetry/propagator-jaeger` 2.8.0, `systeminformation` 5.31.7 | 1 high each | `inngest` | Old Vercel site only, possibly. `inngest` is imported only by the legacy `app/api/inngest/route.ts`. On Azure that route answers 404, and the worker never loads it |
| `zod` 3.25.76 / 4.4.3 | 2 high | `inngest`, `@anthropic-ai/sdk`, `shadcn`; direct in `tools/cbc-mcp-memory/package.json` | As `inngest`. The `tools/` copy is a development tool |
| `@modelcontextprotocol/sdk` 1.29.0, `ip-address` 10.2.0, `body-parser` 2.2.2 | 4, 1, 1 high | `shadcn` only (`body-parser` also `inngest`) | No. Nothing imports `shadcn`, a code-generation tool listed as a production dependency |
| `fast-uri` 3.1.2, `js-yaml` 4.2.0, `cross-spawn` 7.0.6 | 7, 3, 2 high | ESLint (dev) and `shadcn` | No |
| `postcss` 8.4.31 / 8.5.15, `browserslist` 4.28.2, `source-map-js` 1.2.1, `nanoid` 3.3.12 | 2, 2, 1, 2 high | `next` and Tailwind at build time | No, build only. `postcss` is the Gate 004D deferral |
| `brace-expansion` (several) | 11 high | ESLint (dev), `shadcn`, `inngest` | No |

## 3. `next` advisories against this app

None of the following exist in the code (`d43dc43` and `c8c4d6b`):

- Server Actions (`"use server"`);
- `"use cache"`;
- `next/og` or `ImageResponse`;
- rewrites, i18n, an `images` configuration or `next/image`.

| Alert | Advisory | Applies? |
| --- | --- | --- |
| #79, #132 (critical) | Remote code execution in the Image Optimization API (AVIF, SVG) | **Endpoint reachable.** The Azure proxy matcher excludes `_next/image`, so the allowlist never sees it, and the default optimizer is on. The attack preconditions are not verified. Treat as exposed. Vercel runs its own image service; its exposure is unverified |
| #101 (high) | Server-side request forgery in Image Optimization | As above |
| #81 (critical) | Remote code execution on Windows-hosted servers | No: both sites run on Linux |
| #91 (critical), #134 (critical), #36 (high) | `next/og`; `use cache`; rewrites | No: not used |
| #23, #131 (high) | Denial of service with Server Actions | Probably not: no Server Actions |
| #33 (high) | Server-side request forgery in Server Actions on custom servers | Probably not: the standalone `server.js` is not a custom server |
| #38 (high) | Proxy bypass with Turbopack and a single locale | Probably not: no i18n. To confirm, because the proxy is the Azure allowlist |

Clearing every `next` alert needs **16.4.1** (16.2.11 clears only #23, #33, #36 and #38).

## 4. Remediation plan (each step separately approved)

1. **Upgrade `next` to 16.4.1** (and `eslint-config-next` to match).
   - Approval: a dependency change, and it lifts the Gate 004D PostCSS deferral, because Next's bundled `postcss` moves with it. Both are founder decisions.
   - Read `node_modules/next/dist/docs/` for 16.3 and 16.4 first (AGENTS.md).
   - Validation: a build, the test suites and the container smoke tests.
   - Delivery: the fix must reach PR #59's line (the Azure images) and the code `vercel-production` serves (founder fast-forward, R3 procedure).
2. **Interim mitigation, no package change.** Take `_next/image` out of the Azure proxy's matcher exclusion, so the allowlist answers it with 404. Code change on PR #59's line.
3. **Move `shadcn` to `devDependencies`.** This drops the `shadcn`-only packages from the production tree and the worker image.
4. **Slim the worker image.** Bundle the worker, or give it its own manifest, so only `pg` and its own code are installed.
5. **The `inngest` subtree.** Transitive fixes need parent upgrades or an amendment to section 13, because `npm update` and overrides are forbidden. Retiring Vercel removes `inngest` from what is live.
6. **Development and build-only alerts**: lowest priority.

**Order chosen by the founder:** step 2, then step 1.

## 5. Constraints that affect delivery

- The Azure allowlist proxy exists only on `gate-008b-azure-oidc-foundation` (PR #59). `master`'s `proxy.ts` has no Azure-only mode.
- The cutover record (`docs/authorizations/2026-12-17-azure-cutover.md`, item 3) lets an agent build images **only from `master`**. Until PRs #58 and #59 merge, a rebuilt Azure image with a fix from PR #59's line is a founder build. Deploying it is always founder-only.
- Vercel Production is pinned to `vercel-production` at `c8c4d6b` (founder-reported). Fixes reach it only when the founder fast-forwards that branch.
