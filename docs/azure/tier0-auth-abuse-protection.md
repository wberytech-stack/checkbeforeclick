# Tier 0 authentication abuse protection

Status: implemented in code on `gate-008b-azure-oidc-foundation`; **no Azure resource, setting or paid service is changed**.
Tier 1 (edge/WAF) remains the proposal in `edge-abuse-protection-proposal.md` and needs founder cost/approval.

## What it does
`src/security/azureAuthAbuseLimiter.ts`, applied in `app/auth/azure/start/route.ts` and `app/auth/callback/route.ts`
before any database or Entra work:

| Route | Per client (60 s) | Per route aggregate (60 s, per replica) |
|---|---|---|
| `/auth/azure/start` | 10 | 120 |
| `/auth/callback` | 20 | 240 |

* Over-limit requests get a generic `429`, `Retry-After`, `no-store`, no counts and no addresses.
* State is in memory and bounded (5,000 client keys). When the table is full, unknown clients are governed by the
  aggregate bucket only — precision degrades, memory and admission stay bounded.
* A limiter fault never blocks sign-in and never throws (fails open to the existing, already fail-closed handlers).
* The effective platform limit is `replicas x per-replica limit`. Staging runs one replica (`main.bicep` maxReplicas 1);
  production caps at 3.

## Trusted ingress: client addresses are NOT trusted by default
Nothing is read from `X-Forwarded-For` unless the deployment declares it:

* `CBC_AZURE_TRUSTED_CLIENT_IP_HEADER` — `x-forwarded-for` or `x-azure-clientip` only (anything else is ignored).
* `CBC_AZURE_TRUSTED_PROXY_HOPS` — 1–3, default 1. For `X-Forwarded-For` the entry **counted from the right** by this many
  hops is used, because left entries are attacker-supplied. If there are fewer entries than hops, or the value is not a
  valid address (ports are stripped; IPv6 is grouped by /64), the request falls back to the aggregate bucket only.

With the variable unset (current state, and the shipped default) only the aggregate buckets operate. They protect the
database and Entra but let one abuser consume the aggregate for everyone for the window; that is the accepted Tier 0
trade-off until the header is verified.

## Verification procedure before enabling per-client keying (read-only, staging; needs an authorized operator)
No agent has staging access, so this is **not exercised**. Offline tests (A01–A10) prove the parsing rules only.

1. From two distinct networks (A: operator workstation, B: phone hotspot) request `/auth/azure/start` once with
   `X-Forwarded-For: 203.0.113.9` and once without. Capture the response of the platform's own request log entry for the
   header *as received by the container* (Container Apps console/system log query for the request headers is not
   available; use a throwaway read-only diagnostic revision if the founder approves one).
2. Confirm that the platform **appends** the observed client address as the rightmost entry and that
   the leftmost value you supplied is preserved unchanged (this proves the right-count rule and that spoofing only
   affects left entries).
3. Confirm the number of proxies in front of the container (Container Apps ingress only = 1; adding Front Door = 2) and set
   `CBC_AZURE_TRUSTED_PROXY_HOPS` accordingly.
4. Only then set `CBC_AZURE_TRUSTED_CLIENT_IP_HEADER=x-forwarded-for` through the founder-approved IaC apply, and repeat
   step 1 from A with 11 rapid requests: A must receive 429 while B (and A with a rotating spoofed left entry) behaves as expected.

## Out of scope / residual risk
Distributed floods from many addresses, per-replica (not global) counting, and L7 bot filtering — covered by the Tier 1
edge proposal. Scan submissions already have per-tenant admission control (migration-independent limits + migration 011 expiry).
