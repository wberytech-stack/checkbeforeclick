# Azure-native edge abuse protection: proportionate proposal (draft)

Proposal only. **Nothing here provisions a service or changes spend.** Any paid component needs the founder's cost approval; infrastructure changes follow AGENTS.md section 20. Prices are unverified estimates unless stated.

## 1. What is exposed and what each abuse costs

| Surface | Unauthenticated? | What one request costs us | Existing protection |
| --- | --- | --- | --- |
| `GET /azure/welcome`, `/azure`, static assets | yes | CPU/egress; scale-out | Container Apps scale rules |
| `GET /api/healthz` | yes | trivial | none needed |
| `GET /auth/azure/start` | yes | **one PostgreSQL write** (`oidc_login_states`, 6-minute expiry, purged opportunistically on insert) and an Entra redirect | none per client |
| `GET /auth/callback` | yes | state lookup, token exchange to Entra only for a valid sealed state | one-time state, issuer-pinned transport |
| `POST /api/azure/scans` | no (session) | one scan row + outbox job | per-tenant admission control (this PR) |
| Account creation (Entra sign-up) | yes | a new organization row on first sign-in | Entra External ID's own throttling and lockout; no CBC limit |

Cost model: Web Risk spend and queue drain are bounded by the **worker** (`batchSize` 1 per run), not by admission. Abuse mainly threatens (a) database growth and write load, (b) queue latency for all tenants, (c) scale-out compute, (d) account-creation spam.

## 2. Tiers

**Tier 0: no new spend, in this release (recommended now).**
1. Cap compute: set the web app `maxReplicas` (small, e.g. 2-3) and an HTTP-concurrency scale rule, so a flood cannot scale cost without bound. This is an IaC parameter change (founder-approved apply).
2. In-app per-client limiter on `/auth/azure/start` and `/auth/callback` (sliding window, bounded keys, fail-closed at capacity, same pattern as the reviewed `lib/security/rateLimit.ts` in PR #55). Limitation: per replica, so effective limit is N x replicas; acceptable at `maxReplicas` 2-3. Client key: the rightmost `X-Forwarded-For` entry added by the Container Apps ingress (verify with a read-only test in staging before trusting it).
3. Alert, do not block: Log Analytics query + alert on 429 rate, `/auth/azure/start` rate and scan queue age (needs the queue-depth function in section 3).
4. Sign-up abuse: rely on Entra External ID protections; consider requiring email verification in the user flow (configuration, no cost).

**Tier 1: paid edge, when real traffic or abuse justifies it.** Azure Front Door **Standard** in front of the app with a WAF policy containing a custom **rate-limit rule** (for example per client IP on `/auth/*` and `/api/*`) and geo/IP rules as needed. Lock the origin to Front Door by an ingress IP restriction on the `AzureFrontDoor.Backend` service tag plus a check of the `X-Azure-FDID` header in the app. Cost: a monthly base fee plus per-request and data charges; Standard is believed to be in the tens of US dollars per month (**unverified**, confirm with the pricing calculator). `FOUNDATION.md` lists Front Door Premium/WAF as out of scope for the first cutover, so adoption is a scope decision.

**Tier 2: later.** Front Door Premium (managed rule sets, bot protection), Defender for Cloud plans. Not proportionate yet.

Rejected: Application Gateway WAF v2 (fixed monthly cost far above need), per-IP Container Apps IP allow-lists (the product is public).

## 3. Gaps that need a migration (not done; founder approval required)
- **Global queue visibility and fairness.** The RLS-restricted app role cannot see other tenants' queue rows, so no per-platform queue cap is possible in the app, and the outbox claim order is global FIFO, so one tenant's backlog delays everyone. A reviewed `SECURITY DEFINER` function returning platform queue depth/age (granted to the web role), and a claim query that round-robins by organization, would fix both. Draft, validate on a disposable cluster, approve, then apply.
- **Worker throughput.** Drain capacity is `batchSize` per cron tick (shipped: 1 per 5 minutes; profile: every 15). Raising it raises paid Web Risk calls; decide with a budget alert on a dedicated key.

## 4. Recommendation
Do Tier 0 items 1-3 in the next gate (code + IaC parameter, no new service). Defer Tier 1 until staging shows real abuse or the founder chooses to buy the protection, with a cost estimate from the pricing calculator attached to the approval request.
