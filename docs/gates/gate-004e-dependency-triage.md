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

## 6. Web app image redeploy log (2026-12-18)

On 2026-12-18 the founder asked for an image-only redeploy of `ca-cbc-azweb-cc-001` from `master` at `0645f0e54a755b54192ed169b3dd8c3259c0bd84` (#59, Next.js 16.4.6, with the `_next/image` endpoint off).

The agent's actions ran under `docs/authorizations/2026-12-17-azure-cutover.md`:
- item 1, read-only `show`/`list`;
- item 3, `az acr build` from a `master` commit;
- item 5, read-only post-checks.

The deployment itself is founder-only under sections 8 and 20 and the record's "Not permitted" list, so the founder ran it. Credential: the founder's own Azure CLI sign-in, already active on the founder's PC (tenant `c1ee93a7-7bcb-4268-a528-cec5cf08b46d`, subscription `62396a6e-7161-417b-b731-c2a51fed34d4`). No `az login` was needed, and the agent printed and stored nothing. All times are UTC.

| # | Who | Command / target | Result |
|---|---|---|---|
| 1 | agent | `az containerapp show -g rg-cbc-prod-canadacentral-001 -n ca-cbc-azweb-cc-001 --query properties.template`, saved outside the repo | Live before: revision `--ssrnyp8`, image `cbc-azure-web@sha256:2e3abf4fa1ae3c54e84040dde0acab0d8bdc8a4c5d81081c81d50b78f8bbd486`, `minReplicas` 0, `maxReplicas` 1, `Single` mode. The template holds secret references only. |
| 2 | — | Sign-in | Not needed; the existing session already matched the tenant and subscription. |
| 3 | agent | `az acr build -r crcbcprodcc001 -f Dockerfile.azure-web -t cbc-azure-web:0645f0e54a755b54192ed169b3dd8c3259c0bd84 .`, from a clean worktree at `0645f0e` | ACR run `cx5` succeeded at 07:11:43, digest **`sha256:f29b25364bb44561dfbd20712b3218881663fb617f18fcd177a7f8fe30911a2e`**. The local CLI crashed while streaming the log (Windows `charmap` cannot print `▲`); the remote run was unaffected. |
| 4 | founder | `az containerapp update -g rg-cbc-prod-canadacentral-001 -n ca-cbc-azweb-cc-001 --image crcbcprodcc001.azurecr.io/cbc-azure-web@sha256:f29b2536…1a2e` | Provisioning `Succeeded`; new revision `--0000002` created at 07:13:52. |
| 5a | agent | `az containerapp revision list … --all` | `--0000002`: Healthy, `RunningAtMaxScale`, 100% traffic, 1 replica (Healthy at 07:14:30). |
| 5b | agent | Settings before vs after | Only `containers.0.image` changed. The three secret-backed variables now show an empty `value` next to an unchanged `secretRef`; that is how the CLI writes them back. Ingress (external, port 3000, `allowInsecure` false, no custom domains), scale, secrets (3) and `Single` mode are unchanged. |
| 5c | agent | HTTPS to `https://ca-cbc-azweb-cc-001.jollyforest-b640f652.canadacentral.azurecontainerapps.io` | `/api/healthz` 200; `/_next/image?url=/x.png&w=64&q=75` **404**; `/azure` 200; `/api/azure/session` 200; `GET` and `POST /api/scan` 404. |
| — | — | Rollback | Not needed. The command, if ever required, is founder-run: `az containerapp update … --image crcbcprodcc001.azurecr.io/cbc-azure-web@sha256:2e3abf4fa1ae3c54e84040dde0acab0d8bdc8a4c5d81081c81d50b78f8bbd486`. |

### Actions not taken by this agent (founder-confirmed)

- **ACR runs `cx3` and `cx4`.** Two other `az acr build` quick runs of the same tag, `cbc-azure-web:0645f0e…`, ran at 07:05:41 (`cx3`, digest `sha256:1bd4decbc2642969a5d3702ab9143b5673d187430a7f31e894655c4706eeb9fa`) and 07:08:30 (`cx4`, digest `sha256:4a63ced9d39f7e9d918ebe7c071d26559738c6b68c4dcdce8153b937a9f089dc`). Repeat builds give new digests, so the tag now points to `cx5`'s digest.
- **Revision `--0000001`.** It was created at 07:10:45 with the `cx4` image (`4a63ced9…`), before the founder's update in step 4. It was Healthy, then deactivated when `--0000002` took traffic (`Single` mode).
- **Who did them.** This agent's only Azure calls were steps 1, 3 and 5. On 2026-12-18 at 07:13 UTC the founder confirmed in their own words (relayed from the founder's other session) that the `cx3` and `cx4` builds were theirs: "Yes, that was me". Asked whether they had also run the update, the founder replied "not sure". At 07:17 UTC the founder confirmed, in their own words and again relayed, that they also created revision `--0000001` ("Yes, that was me"). It was a founder deployment of the `cx4` image, outside this agent's actions, and it was superseded by `--0000002` three minutes later.

Not touched: the worker job `caj-cbc-urlworker-cc-001`, DNS, Entra, Key Vault, the database, and the other images.
