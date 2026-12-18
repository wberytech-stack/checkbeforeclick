# Gate 008B — Azure External ID OIDC security foundation

**Status:** Draft, code-only. No route wiring, live identity calls, credentials, provisioning, database writes or deployment.

**Purpose:** Replace the future Supabase Auth dependency with a secure OIDC authorization-code flow, using Microsoft Entra External ID. Existing Supabase users do **not** need migration (founder decision 2026-11-01). This is independent of Gate 008A's draft Azure data-plane PR #58.

## Changed files

- `src/security/azureOidc.ts`: dependency-free PKCE/state/nonce generator and strict RS256 ID-token verifier, with injected JWKS and clock.
- `scripts/azure-auth/test-oidc.ts`: 49 offline positive/negative tests using locally generated RSA keys.
- `src/security/azureOidcTransport.ts`: server-side trusted-issuer OIDC discovery, JWKS loading and authorization-code token exchange, with injected fetch.
- `scripts/azure-auth/test-transport.ts`: 40 offline transport security tests, all using fake fetch without network access.
- `.github/workflows/azure-oidc-validate.yml`: read-only PR validation for both test suites, with no secrets, deployment or cloud access.
- This gate document.

## Security design

1. Authorization uses only `response_type=code` and `code_challenge_method=S256`; random 256-bit state, nonce and code verifier are independent. Callback state is compared in constant time. The caller must consume state exactly once.
2. Issuer, authorization endpoint and redirect URI must be HTTPS, without credentials, fragments or caller-controlled query parameters. The redirect URI is a fixed `/auth/callback` path.
3. The ID token must be an RS256-signed three-part JWT. `alg=none`, algorithm confusion, critical headers, unknown or duplicate `kid`, weak RSA keys and invalid signature are rejected.
4. `iss` must exactly match the trusted issuer, `aud` the configured client ID, and `azp` the client ID when multiple audiences are present. Nonce and expiry checks are mandatory.
5. Only verified `(issuer, sub)` is the account key. Email and display name are informational, never linking keys. Azure database `app_sign_in` in PR #58 binds that pair to a user.
6. Discovery is built from a **configured, exact Entra issuer**, not from request parameters or JWT `jku`/`x5u`. The metadata issuer must match exactly; authorization, token and JWKS URLs must use HTTPS, the same origin **and the same tenant path**. No redirects, query parameters, userinfo or fragments are allowed.
7. Provider requests use a 5-second abort signal, a 5-minute bounded metadata/JWKS cache, explicit refresh for key rotation, no-store, generic errors, content-type checks and size-limited streamed JSON. Failed fetches are not cached. Token exchange uses POST form encoding with the original PKCE verifier and exact callback URI; a confidential-client JWT assertion is optional and never logged.
8. The returned ID token is **unverified** until `verifyIdToken` checks its signature, issuer, audience, nonce and time. The transport does not create sessions or trust claims. No dependencies or environment settings were changed.

## Still required before login works

- Implement a server-only callback with a one-time, replay-resistant state record; store nonce and PKCE verifier in authenticated encrypted HttpOnly Secure SameSite=Lax short-lived state, clear it on every outcome, and rotate the session.
- Verify the returned ID token with the trusted JWKS, allowing at most one forced refresh for key rotation; never accept an unverified token or a client-supplied identity.
- Implement an approved confidential-client assertion mechanism for Entra's server-side code redemption if the chosen app registration requires one. No app registration or credentials are configured here.
- Integrate `signInWithIdentity` in PR #58 using transaction-local tenant context, issue a secure authenticated session, implement logout/expiry/invalidation and end-to-end negative tests.
- Check actual Entra discovery endpoint compatibility in a separately approved environment before any deployment.

## Verification evidence

Local Node 22.16.0, **offline** (2026-11-01):

```bash
node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/azure-auth/test-transport.ts
# === Gate 008B trusted OIDC transport: 40 passed, 0 failed ===

tsc --noEmit --target ES2017 --lib esnext,dom --module esnext --moduleResolution bundler --allowImportingTsExtensions --skipLibCheck --strict --types node src/security/azureOidcTransport.ts scripts/azure-auth/test-transport.ts
# exit 0 (local Node type definitions; transport is independently typecheckable without a stub)
```

The earlier 49 OIDC foundation tests and GitHub CI success at commit `2b7d1ce` are separate evidence. CI for the new commits must be inspected independently. No real Entra sign-in, live network, database test, browser test or production build was run for this transport slice. No Azure resource, Supabase account, secret, deployment, migration or paid service was touched.

## Explicitly out of scope

- No Entra tenant/app registration, Azure resources, database, secrets, environment changes, deployments, master merge, staging bootstrap, Supabase migration or paid API calls.
- No claim that the application already authenticates with Azure.

## One-time login-state protection (follow-up implementation)

`src/security/azureAuthState.ts` adds a purpose-bound AES-256-GCM encrypted OIDC login-state
cookie, bound to the exact issuer/client ID. The cookie uses a random 96-bit IV,
authenticated key ID, a five-minute lifetime, and `__Secure-cbc-oidc` with
`Secure; HttpOnly; SameSite=Lax; Path=/auth/callback`. The callback must clear
the cookie with the identical path on *every* outcome. No provider tokens or
application credentials are stored in the cookie.

**Critical:** encryption does **not** make a login state one-time. Issuance must
atomically reserve the SHA-256 digest of the random state in a shared durable
store, and callback must atomically consume the unexpired record. The
`LoginStateStore` interface deliberately has **no in-memory production
implementation**. The PostgreSQL implementation must use a unique digest
constraint and a single atomic `DELETE ... WHERE expires_at > now() RETURNING`
(or equivalent) with a short TTL. A failed reservation or consumption denies
login; the callback must not exchange an authorization code without a successful
consume. Concurrent callbacks must never both succeed. Do not use a process
Map or a non-atomic SELECT-then-DELETE in Azure Container Apps.

The state cookie is not an authenticated application session. Implement session
rotation, logout, expiry/invalidation and the verified Entra callback separately.
Key material is supplied by a server-only caller and is **not** read from any
environment variable by this module; runtime secret configuration remains a
founder-only operation. Maintain a previous decryption key during a bounded
rotation window and never accept unknown key IDs.

### Verification for this follow-up

- Node 22.16.0, offline: `node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/azure-auth/test-state.ts` → **29 passed, 0 failed**.
- Standalone strict TypeScript check for the new module/test → exit 0, using
  installed local Node type definitions and a local-only type stub for
  `LoginChallenge` (not committed). This is **not** a full repository typecheck.
- The exact committed Git blob SHAs were independently compared with the tested
  local files: `src/security/azureAuthState.ts` =
  `1b649bf0e6daf0e2a5647d5a67b13eb2837fe84f`;
  `scripts/azure-auth/test-state.ts` =
  `76adddbe47a2fa6f83bbe4a61088a8533632df9b`.
- The PR validation workflow now includes this suite. GitHub CI on the
  new head must be checked independently; no live Entra sign-in, Azure DB,
  production build or browser callback was exercised.
- No secrets, environment, dependency, cloud or database settings changed.


## PostgreSQL-backed replay store adapter (follow-up)

The new server-only module **src/server/auth/postgresLoginStateStore.ts** implements LoginStateStore against the two functions introduced in **Gate 008A draft migration 006**:
- reserve: parameterized call to app_reserve_oidc_login_state, with a SHA-256 digest and expiry seconds;
- consume: parameterized call to app_consume_oidc_login_state, with a digest only. The database clock is authoritative and the caller's nowSeconds is deliberately not passed to SQL.
- The adapter accepts only a canonical lowercase 64-character digest and safe integer timestamps, requires exactly one boolean-true database result, and fails closed with a generic error on query failure. It never logs or returns SQL errors, connection details, state digests or secrets.

**Critical transaction boundary:** the injected query executor must COMMIT each reserve or consume before resolving (e.g., a PostgreSQL pool's autocommit query method, or a dedicated short transaction). Do not wrap state consumption, Entra token exchange and session issuance in a single database transaction: rolling back after an external token exchange would resurrect the replay record. The callback must consume before exchanging a code. This module is not yet wired to a route or a live database.

**Validation:** scripts/azure-auth/test-postgres-state.ts contains 18 offline checks for bound parameters, strict boolean responses, malformed inputs, fail-closed errors, and database-clock authority. The read-only PR CI workflow invokes it with the react-server condition. A separate disposable PostgreSQL suite for migration 006 lives in PR #58. CI results for these new changes must be checked before marking them passed; no Azure resource or real database has been touched.


## Server-side callback sequencing (follow-up)

Added `src/security/azureOidcCallback.ts` (testable orchestration) and `src/server/auth/redeemAzureCallback.ts` (server-only binding to the real `consumeLoginState`, `verifyIdToken`, and pinned `TrustedOidcTransport`). This is **not yet a browser route or authenticated session**.

The callback:
1. Rejects ambiguous provider error/code responses, invalid code characters/length and unsafe callback redirects before any external request.
2. **Atomically consumes the durable login-state record before code exchange**; replay or database failure prevents token exchange.
3. Uses the sealed cookie's PKCE verifier and nonce, and server-configured issuer, audience and redirect; no browser-supplied identity is accepted.
4. Verifies the ID token signature, issuer, audience, nonce and expiry. A signing-key mismatch permits **one** forced JWKS refresh and one final verification; nonce/issuer/audience/time errors never refresh.
5. Returns only a verified identity, never a session or unverified token. Errors are generic and do not expose token, state, provider or database details.

**Actual offline validation:** `node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/azure-auth/test-callback.ts` → **22 passed, 0 failed** on Node 22.16.0. A standalone strict TypeScript check of the two modules and tests returned exit 0 using local temporary type declarations; this is **not** a full repository typecheck. The three new committed file blob hashes were independently compared to the locally tested source. The read-only PR CI now runs the callback suite; verify the new-head CI separately.

**Still needed before a working login:** server-side `/auth/login` and `/auth/callback` routes, always clearing the state cookie on callback success/failure; durable revocable session creation/rotation/logout; `signInWithIdentity` integration with Gate 008A's database; runtime configuration and a separately approved live Entra compatibility test. No production database, Azure resource, secret, deployment, dependency, manual workflow dispatch or master merge was changed.

## Opaque authenticated session credentials (follow-up)

`src/security/azureSession.ts` now provides cryptographically random, 256-bit,
canonical base64url session tokens and a purpose-separated SHA-256 digest for
database lookup. **Only the digest may be persisted**; no claims, identity,
tenant, or expiry are trusted from the browser. Cookies use the host-only
`__Host-cbc-session` prefix, `Path=/`, `Secure`, `HttpOnly`,
`SameSite=Lax`, and a maximum 12-hour browser lifetime. Cookie parsing
rejects duplicates, non-canonical encoding, CRLF, and oversized headers.
Logout cookie deletion uses the same name and path.

**This is not yet an authenticated session.** The token generator is explicitly
named `createUnpersistedAzureSessionToken`. No route may set the cookie
until an Azure PostgreSQL transaction has committed the token digest,
verified identity binding and server-side expiry. Each authenticated request
must check durable expiry and revocation. Rotation must atomically revoke the
old digest and commit the new one before setting the replacement cookie.
On logout, revoke the durable digest and clear the cookie; if revocation
fails, fail closed and never imply that server-side access was revoked.
Use POST plus origin/CSRF protection for logout and other mutations;
SameSite=Lax alone is not a complete CSRF defense.

**Offline validation (2026-11-01):**
`node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/azure-auth/test-session.ts`
→ **34 passed, 0 failed** on local Node 22.16.0. The committed Git blob
SHAs matched the locally tested files: source
`49d95c53f5afd74f04c5116c03f3323fb501d71a`, test
`36a1830c3c8c4c707384a118b5647d71ef19974f`.
The PR's read-only GitHub CI now runs this suite. Full repository TypeScript
and CI for these commits must be checked separately; local standalone
TypeScript validation was not available due to missing Node type definitions.
No database, Entra tenant, Azure resource, secrets, deployment, or paid
API were touched.

**Next implementation:** add draft migration 007 in PR #58 for a
least-privileged, digest-only, expiring/revocable session ledger with
atomic rotation and tenant-safe identity lookup; then implement the
server-only adapter and browser routes in PR #59.


## 2026-11-01 — strict callback HTTP boundary (draft, no route switch)

- Added `src/security/azureCallbackHttp.ts`: framework-neutral `Request` → `Response` handler for the **future** Entra `/auth/callback` route. It accepts only an exact configured HTTPS public origin and pinned issuer, never Host or X-Forwarded-* as redirect authority.
- It rejects duplicate and unknown callback query keys (including percent-encoded aliases), invalid/missing state or code, provider errors, issuer mix-up, malformed or duplicated encrypted login-state cookies, and oversized requests **before** calling `completeAzureLogin`.
- Success emits only the canonical, committed `__Host-cbc-session` cookie returned by `completeAzureLogin`; all paths clear `__Secure-cbc-oidc`, use fixed 303 redirects and private/no-store responses. Invalid configuration returns 503 without redirect.
- Added `scripts/azure-auth/test-callback-http.ts` with **30** offline positive/negative HTTP boundary checks; read-only PR CI runs them via the existing test-only TypeScript resolver. No provider, database or cloud access.
- The local Node 22.16.0 run passed **30/30** with the actual new source/test files and temporary stand-ins for the already-tested `azureAuthState` and `azureSession` primitives. Those stand-ins are **not committed** and are not evidence of a full integration test. Both committed Git blob SHAs match the locally executed new files: source `74cd6b0`, test `562d479`. GitHub CI must validate against the actual repository dependencies.
- **Not yet wired:** the existing `app/auth/callback/route.ts` still handles legacy Supabase callback traffic. Switching it must use a real committed/autocommit Azure PostgreSQL executor from draft PR #58, verified Entra transport and configured keys, and must not reuse the insecure legacy database pool on master. No deployment, secret, live database or identity-provider changes were made.

**Next coding action:** implement the secure server-only Entra runtime binding (issuer/client/origin/key validation, PR #58 verified-TLS/autocommit database pool) and wire the Next.js `/auth/callback` route to this handler, with route-level regression tests. Do not deploy before separate founder approval.

## 2026-11-01 — issuer-pinned login initiation (draft)

- `startAzureLogin` obtains authorization metadata through the trusted issuer-pinned transport, generates independent PKCE/state/nonce, and **awaits committed one-time PostgreSQL state reservation** before returning the encrypted HttpOnly state cookie and authorization URL.
- `handleAzureLoginStartHttp` accepts only an exact configured HTTPS origin and `GET /auth/azure/start` without query/fragment. It validates the full authorization URL (tenant path, client ID, fixed callback, PKCE S256, state, nonce and scope) and canonical state cookie before emitting a no-store 303 response. It rejects browser-provided redirects and sanitizes failures.
- `scripts/azure-auth/test-login-start.ts` covers 31 offline initiation, injection and failure cases, now included in read-only PR CI. No real identity-provider, PostgreSQL, route, secret or cloud call is performed.
- **Not yet wired to the Next.js route**: the existing legacy Supabase login/callback remains unchanged until secure Azure PostgreSQL pool and runtime config from PR #58 are integrated. No claim of a working browser login or deployment.


### Fail-closed runtime configuration (2026-11-01)

`src/server/auth/azureRuntimeConfig.ts` validates fixed server-side settings before either browser route can initiate Entra login. The following are **configuration names, not values**; none are created or changed by this PR:

- `CBC_AZURE_PUBLIC_ORIGIN`: exact canonical HTTPS origin; never derive from `Host` or `X-Forwarded-Host`.
- `CBC_AZURE_OIDC_ISSUER`: exact issuer-pinned HTTPS Entra External ID issuer ending in a tenant path and `/v2.0`.
- `CBC_AZURE_OIDC_CLIENT_ID`: registered application client ID.
- `CBC_AZURE_OIDC_STATE_ACTIVE_KID`: active AES-GCM key identifier.
- `CBC_AZURE_OIDC_STATE_KEYS`: comma-separated `kid:base64url(32 random bytes)` values. Operator-provisioned secret; **never commit a real value**. At most three keys, no duplicate IDs, and the active key must be present.

For rotation, add the new key, switch the active ID, retain the previous key for at least the five-minute login-state lifetime plus clock tolerance, then retire it separately. Invalid/missing config, noncanonical origins, malformed key material and ambiguous key IDs all fail closed without exposing the environment.

The offline `test-runtime-config.ts` suite exercises 37 positive/negative cases with random ephemeral fixture keys. It performs no network or cloud calls. This is a prerequisite for route wiring, **not** a live login route. No secrets were provisioned and no Azure configuration was modified.


### Azure logout route wiring (draft, 2026-11-01)

- Added POST-only \`/auth/azure/logout\`, invoking the existing CSRF-safe HTTP boundary and digest-only PostgreSQL revocation adapter inside a transaction that must commit before a successful redirect.
- The route uses the verified-TLS, managed-identity PostgreSQL pool from draft PR #58, copied **unchanged** into this PR as a temporary cross-PR dependency. It must not use the legacy \`rejectUnauthorized: false\` pool. When integrating #58 and #59, preserve the secure shared implementation without duplicating pools.
- Malformed database boolean results now raise a sanitized storage error rather than being interpreted as an idempotent logout. A failed revocation returns HTTP 503 and clears the browser cookie, but does not claim the durable credential was revoked.
- Added offline route-level regression tests and CI wiring. **Not deployed**, not executed against any persistent database; migration 007 and managed-identity principal require separate founder approval. Existing Supabase logout remains unchanged until cutover.

## Gate 008C: callback-origin correctness behind a reverse proxy (2026-11-15)

**Observed:** the real Next 16 standalone server (`.next/standalone/server.js`, the `Dockerfile.azure-web`
entrypoint, `HOSTNAME=0.0.0.0`) was built with `CBC_AZURE_ONLY_MODE=1` and probed through a temporary,
uncommitted route handler. Route handlers receive `request.url` with the **bind origin**:

| Request headers | `request.url` origin |
| --- | --- |
| `Host: 127.0.0.1:3917` | `http://0.0.0.0:3917` |
| `Host: cbc.example`, `X-Forwarded-Proto: https` | `https://0.0.0.0:3917` |
| `Host: internal`, `X-Forwarded-Host: cbc.example`, `X-Forwarded-Proto: https` | `https://0.0.0.0:3917` |
| `Host: evil.example`, `X-Forwarded-Host: evil2.example`, `X-Forwarded-Proto: http` | `http://0.0.0.0:3917` |

The host is never taken from `Host` or `X-Forwarded-Host`; only the scheme follows `X-Forwarded-Proto`.

**Defect:** callback, login start, logout and scan creation required `new URL(request.url).origin === publicOrigin`,
which can never hold in that server. Every legitimate request was rejected (fail closed, not a security hole).

**Fix:** the `request.url` origin is no longer authorization input. Only its path and query are read. The trusted
origin is the server-configured `CBC_AZURE_PUBLIC_ORIGIN`, which alone builds `Location` and `redirect_uri`.
No `Host`, `X-Forwarded-*` or `Forwarded` header is consulted.

The following are unchanged:
- the one-time state and nonce sealed into the host-only `__Secure-`/`__Host-` cookies;
- the strict allow-list of callback parameters (an attacker-supplied `redirect_uri` or `next` is denied);
- the RFC 9207 `iss` check;
- the browser-set `Origin` header and Fetch Metadata CSRF checks on logout and scan creation;
- issuing the session cookie only after the database commit.

**Evidence:**
- Unit regressions in `test-callback-http`, `test-callback-route`, `test-login-start`, `test-login-start-route`,
  `test-logout-http` and `test-scan-create-route`. They cover:
  - a proxied request with an internal origin is accepted;
  - hostile `Host`, `X-Forwarded-*`, `Forwarded` and `Origin` headers change nothing;
  - a full committed callback sequence with `redirect_uri` equal to `publicOrigin/auth/callback`;
  - replay, a forged nonce and an attacker `redirect_uri` are denied;
  - CSRF is still enforced.
- `scripts/azure-auth/test-standalone-origin.mjs` runs the real server, directly or as the CI image:
  - 7/7 pass on the fix;
  - 4/7 on the previous code, where O1, O2 and O6 fail (proxied logout and scan creation rejected).
- Mutation check: 7/7 killed.

**Not established:** live Entra login, and Azure Container Apps' exact ingress headers. The fix does not depend on
either, because nothing reads those headers.

## 2026-11-29: browser session state, expiry handling and Azure footer (draft)

**Gap found by running the built Azure-only server:** the Security Center showed "Sign in" and "Sign out" at the
same time, never said whether a session was live, and only discovered an expired session when an action failed.
The root-layout footer also rendered as a white strip under the dark Azure pages.

**Changes**
- `GET /api/azure/session` (`src/server/auth/azureSessionStatusRoute.ts`, `app/api/azure/session/route.ts`) returns only
  `{"authenticated": true|false}` from the same expiry, revocation and membership-checked resolution used by every
  protected route, in one committed transaction. No identity, organization, role, expiry instant or digest is returned.
  GET only; any query string is refused; storage failures are 503 so an outage is never reported as "signed out".
  Added to the Azure-only allowlist (`azureWebRouting.ts`) and its tests.
- `src/client/azureSessionUi.ts`: strict body parsing and state transitions. Only an exact boolean counts; a 503 or
  malformed body never signs anyone out. A signed-in browser that is found signed out clears the evidence and
  history from the screen and says "Your session ended."
- `app/azure/page.tsx`: shows Sign in only when signed out or unknown, Sign out only when signed in, a sign-in or
  create-account banner when signed out (Entra's user flow provides sign-up from the same start route), a neutral
  notice when status cannot be checked, and disables Analyze URL when signed out. The status is re-checked every
  60 seconds while visible and when the tab becomes visible. A 401 from scan, history or submit also marks the browser signed out.
- `app/azure/AzureFooter.tsx` and `globals.css`: one themed footer on the Azure pages; the root-layout footer is hidden there.

**Evidence (2026-11-29, offline, no Azure, database, network or secret)**
- `tsc --noEmit -p tsconfig.json`: exit 0.
- All 32 offline CI steps of `azure-oidc-validate.yml` pass locally, including the new
  `test-session-status-route.ts` (13) and `test-session-ui.ts` (20); `test-azure-web-routing.ts` 38.
  Four steps need Docker or `az` and were **not exercised** here.
- `next build --webpack` with `CBC_AZURE_ONLY_MODE=1` succeeded. The sandbox cannot reach Google Fonts, so local stand-in
  font files were used for this check only; the committed code is unchanged. The standalone server contains no
  `@supabase` package.
- Real standalone server: `/api/azure/session` returns `{"authenticated":false}` without a cookie, 400 with a query, 405 for POST,
  404 for a sub-path; legacy routes (`/login`, `/dashboard`, `/api/scan`, `/api/auth/login`) are 404.
- Browser run (Chromium, session endpoint mocked): signed out, signed in, expiry mid-session (history cleared),
  503 re-check keeps the session, first-load outage shows the neutral notice, and one visible footer on a dark surface
  on both Azure pages: 19 of 19 checks.
- ESLint reports no new problem; the two existing `react-hooks` findings in `page.tsx` and `welcome/theme.tsx` are unchanged.

**Not established:** a real Entra sign-in, a real PostgreSQL session, deployment, Azure Container Apps headers,
and the tenant's sign-up user-flow configuration. None was touched.

### 2026-11-29: Codex review fixes on 5576a02 (draft)

- Web Risk API key moved from the request URL query string to the `x-goog-api-key` header (AGENTS.md section 11: no secrets in URLs). The offline test now asserts the key is absent from the URL and present only in the header.
- `canonicalPublicUrl` now enforces the 2048-character limit on the serialized canonical URL, so inputs that expand under percent-encoding (e.g. 400 × "é") are rejected with 400 before any database write instead of being accepted and later failing in the worker/read path. Regression tests added (U05a, C30a).

### 2026-11-29: root redirect origin (Codex P1 on db2cd2c) and lazy legacy import

- In Azure-only mode the proxy no longer builds an absolute redirect from `request.url` (the container bind origin, e.g. `0.0.0.0:3000`, behind the reverse proxy). `/` falls through to `app/page.tsx`, which issues a relative `Location: /azure/welcome`. A relative `Location` returned directly from the proxy is rejected by Next's adapter (ERR_INVALID_URL), so the page handles it. Verified on a real standalone server including a hostile `Host` header.
- Container smoke and standalone-origin tests now require the root `Location` to be exactly `/azure/welcome`. These two Docker-based tests were not run in the sandbox; CI runs them.
- `@supabase/ssr` is loaded lazily and only in legacy mode.

### 2026-11-29: bundled fonts, lint clean-up, noscript sign-in
- Geist and Geist Mono variable fonts (SIL OFL 1.1) are bundled in `app/fonts/` and loaded with `next/font/local`; the build no longer contacts fonts.googleapis.com. `package.json` is unchanged (files were copied from the published `geist` package into the repo; no dependency added).
- Shared `useAzureTheme` (useSyncExternalStore) replaces the effect-based theme code, removing the two `react-hooks` errors; the legacy dashboard apostrophe error is fixed. Lint: 0 errors.
- `/azure` includes a `<noscript>` sign-in link so the Entra entrypoint exists in server-rendered HTML (fixes the real-container smoke assertion that failed in CI on 6245987).
- Customer acceptance plan: `docs/azure/customer-acceptance-plan.md`.
- Azure-only builds send CSP (same-origin only, no framing), nosniff, X-Frame-Options, Referrer-Policy, Permissions-Policy and COOP via next.config.ts; verified with no console violations on a real server, asserted in the container smoke test.
- Inspecting the already-selected scan now bumps refreshKey so the result reloads instead of staying at "Loading scan status…" (Codex P2 on 7ca9da4); verified in a browser against a real standalone server with mocked APIs.

### 2026-11-29: layout and accessibility audit
- The fixed bottom-right appearance pill (overlapped content on phones) is replaced by an in-flow "Appearance settings" bar on the welcome page; no fixed-position element remains on either page.
- Audit method: axe-core 4.10.2 (fetched to a temporary directory with `npm pack`, not added to the repo) with WCAG 2.0/2.1/2.2 A+AA and best-practice rules on `/azure/welcome` and `/azure`, light and dark, 375 px and 1440 px, signed out and signed in (history + a dangerous scan selected), against a real standalone server with mocked APIs. Findings fixed: 12px `text-slate-500` text (contrast 4.34-4.39:1) darkened to `slate-600`; appearance bar not in a landmark; skip link was not the first tab stop on the welcome page; `/azure` overflowed 28 px at 320 px (mobile nav did not wrap); no `prefers-reduced-motion` handling (CSS added, smooth scroll made conditional). Result after fixes: 0 axe violations in all scenarios; 0 horizontal overflow at 320 px; every tab stop has a visible focus outline and is at least 24x24 px.
- Not done: assistive-technology testing (screen reader, voice control) and WCAG criteria that automation cannot assess. This is an automated plus keyboard audit, not a certified conformance statement.

### 2026-11-29: tenant scan admission control (abuse and cost protection)
- `src/server/data/azureScanAdmission.ts`; enforced in `runAzureScanCreateRoute` inside the same tenant transaction, after input validation and before `app_create_scan`. No migration: only existing columns are read; limits live in code. A per-organization `pg_advisory_xact_lock` serializes admission so concurrent requests cannot overshoot.
- Defaults (constants, reviewed in code): at most 10 pending/processing scans per organization created in the last 15 minutes (stale pending scans stop counting so a worker outage cannot lock a tenant out), 10 scans per user per minute, 120 scans per organization per hour. Over a limit: 429 with a coarse `Retry-After`, generic body with no counts, no scan or outbox row created. Malformed DB output fails closed (503). The UI shows a plain-language wait message.
- Tests: 8 new offline cases (C40-C47) plus real-PostgreSQL validation `scripts/azure-data/validate-scan-admission-db.mjs`, wired into `run-disposable-db.sh`: 40 concurrent submissions admit exactly 10; rejected requests leave no scan/outbox rows; another tenant is unaffected; aged pending scans stop blocking. The whole harness passed on a disposable loopback PostgreSQL 16 cluster (removed afterwards).
- Not covered by this control: per-IP/unauthenticated abuse (sign-in start/callback flooding) and `/api/azure/*` read endpoints. Those need edge rate limiting (Azure Container Apps / WAF), which is an infrastructure change; see the release-candidate document. Paid Web Risk spend is bounded indirectly by these limits (max 120 lookups/org/hour) but an organization count is not a global budget cap.

### 2026-11-29: admission control review (supersedes the limits above)
Review findings and changes:
- **15-minute active window undermined queue protection.** A scan still queued after 15 minutes stopped counting, so a tenant could keep adding 10 more while the earlier ones waited. All counts now share one 1-hour window; a pending/processing scan counts until it completes, fails (the outbox reconciler fails exhausted jobs) or is older than an hour (which means the worker is not running, and the hourly cap still bounds growth). Regression D04a (real PostgreSQL): a 30-minute-old pending scan still holds the cap.
- **Throughput mismatch.** The shipped worker uses `batchSize: 1` per run; the Bicep default is one run per `*/5` minutes (12 scans/hour platform-wide; the cutover profile says `*/15`, i.e. 4/hour). Admission previously allowed 120/org/hour. The hourly cap is now 60 and documented as sized against drain capacity. **Platform drain capacity, not admission, is the real bottleneck;** raising worker `batchSize` or cadence changes paid Web Risk usage and needs a cost decision (see the edge-protection proposal).
- **Retry-After.** Was a fixed constant, and when several limits applied it returned the first one's, so honouring it could produce another 429. It is now computed from the oldest counted scan in each window, the longest applicable wait wins, it is never 0 and never above the window; the queue-depth limit returns one worker cadence (300 s) because it clears on completion, not on a timer.
- **Distributed abuse** (many accounts): not addressable per tenant. Per-tenant limits do not bound total queue depth across tenants, the outbox is FIFO across tenants (one tenant's backlog delays others), and queue depth is invisible to the RLS-restricted app role. Fixing this needs a definer function and/or claim-fairness change (a migration) and edge controls: see `docs/azure/edge-abuse-protection-proposal.md`. Not implemented here.
- Tests: offline C41-C47 including C43a-c; real PostgreSQL D01-D05 incl. D04a; full disposable harness passed (184 PASS lines).

### 2026-11-29: logout regression found by a real-browser test (fixed)
- **Defect:** commit `ad6a498` added `Referrer-Policy: no-referrer` to Azure-only responses. With that policy browsers send `Origin: null` on same-origin form POST navigations, so the sign-out form was rejected by the CSRF check (403, blank page) and **users could not sign out**. No offline test could see this because they construct requests by hand; fetch() requests (scan submission) were unaffected.
- **Fix:** `Referrer-Policy: same-origin` (still no referrer to Entra or any cross-origin site). Guard: `scripts/azure-auth/test-security-headers.mjs` (CI step).
- **Evidence:** `scripts/azure-data/validate-browser-logout-e2e.mjs` (run by `run-disposable-db.sh` when `CBC_BROWSER_E2E=1`): real Chromium, real standalone server behind a throwaway TLS terminator (the `__Host-` Secure cookie and https public origin need TLS), real disposable PostgreSQL. 10 checks pass: signed-in UI, authenticated URL submission creates a tenant scan, Sign out click, UI returns to signed-out, cookie cleared, `auth_sessions.revoked_at` set, replay of the old token returns 401, session endpoint unauthenticated, Back does not resurrect the signed-in UI, no CSP violations. Before the fix the same test failed at the sign-out step (403).

## 2026-11-29 - Outstanding-scan recovery, fairness, budget, Tier 0 auth protection, loading states

Changes (all on this branch; nothing applied to any non-disposable database, nothing deployed, no paid provider call):

* **Logout regression** (commit 9ad78f3, earlier): `Referrer-Policy: same-origin`; real-browser E2E BL01-BL10 proves cookie cleared,
  `auth_sessions.revoked_at` set, stolen-token replay 401, Back does not resurrect the session. Re-run with this change set: pass.
* **Migration 011 (DRAFT, validated on the disposable cluster only; edited freely because it has never been applied anywhere):**
  - age-independent outstanding cap: `app_expire_stale_scans` (tenant, session-derived org) and `app_expire_stale_scans_batch`
    (worker) fail scans outstanding > 3600 s and not under a live lease as `failed/unknown` (never "safe"), closing their outbox rows;
  - admission counts every pending/processing scan regardless of age; Retry-After = min(300 s, time until the oldest outstanding
    scan is force-expired), never 0;
  - tenant-fair `app_claim_scan_jobs` (per-organization rank, oldest-first within a tenant), no double claim under concurrency;
  - `provider_budget_usage` + `app_provider_budget_reserve` (daily/monthly caps, advisory-locked, hard ceilings) and lease-bound
    `app_release_scan_job` (attempt refunded, so budget exhaustion never burns the 8-attempt retry allowance);
  - preflight now asserts RLS/denied grants for the new table and each function surface.
* **Worker controls** (`azureWorkerConfig.ts`): CBC_WORKER_BATCH_SIZE, _CONCURRENCY (<= batch, max 4), _LEASE_SECONDS, _MAX_WORK_MS,
  _EXPIRE_AFTER_SECONDS, _PROVIDER_DAILY_CAP, _PROVIDER_MONTHLY_CAP; strict, fail-closed parsing. Defaults reproduce the reviewed
  behaviour (batch 1, sequential) with caps (300/day, 5,000/month) that do not exceed the shipped */5 cadence's capacity.
  Raising throughput or budget is a founder decision. IaC is unchanged: no env vars were added to any template.
* **Tier 0 auth abuse protection**: `azureAuthAbuseLimiter.ts` on `/auth/azure/start` and `/auth/callback`; client addresses are
  ignored unless a trusted ingress header is declared (right-counted X-Forwarded-For); aggregate bucket always on. Verification of
  the live ingress header is NOT exercised (no Azure access); procedure in `tier0-auth-abuse-protection.md`.
* **UI**: skeleton loading states (session check, scan status, history; reduced-motion safe, sr-only status text); the appearance
  control now lives inside the landing header (no separate bar). Verified with real-browser screenshots at 390 px and 1280 px, light
  and dark; no horizontal overflow; theme persists across reload.
* **Governance/release path (NOT ACTIVE)**: `docs/governance/proposed-amendment-agents-md.patch` and
  `docs/azure/release-path-exact-changes.md`.

Validation executed locally: `tsc --noEmit` clean; eslint 0 errors; offline route tests 52/52; worker 14/14; worker controls 11/11;
auth limiter 10/10; theme 18; real-PG harness (migrations 001-011, preflight, first-scan, admission, migration-011 suite 12/12);
Azure-only production build. Not exercised: live Entra/PostgreSQL/Key Vault, Azure ingress headers, Vercel behaviour.
