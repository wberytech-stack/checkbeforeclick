# Azure release candidate: customer acceptance test plan (draft)

Status: draft prepared on PR #59 (gate 008B). Nothing here authorizes a deployment, merge or any Azure action; those stay founder-only (AGENTS.md sections 6.3, 8 and 20).

## Candidate contents
Entra External ID sign-up/sign-in (authorization code + PKCE), opaque `__Host-cbc-session` cookie with a digest-only PostgreSQL session store, tenant-scoped URL submission, reputation-based verdicts with evidence, tenant-isolated recent history, Azure-only standalone image (no Supabase), locally bundled Geist fonts (SIL OFL 1.1), Light/Dark/System theme persisted per browser.

## Preconditions (founder / operator)
1. Entra External ID user flow with sign-up enabled; redirect URIs registered for the staging origin.
2. Staging Container App deployed through the protected `azure-staging` environment with founder approval naming the image digest.
3. Disposable-or-staging PostgreSQL with the 008A schema applied by an approved runbook; runtime role is NOSUPERUSER/NOBYPASSRLS.
4. Web Risk API key in Key Vault (optional). Without it, scans must end as "unknown", never "safe".
5. Two test identities in different organizations (A, B).

## Acceptance cases
| ID | Case | Expected |
|----|------|----------|
| A1 | Open `/` | 307 to `/azure/welcome` on the public origin |
| A2 | Landing page at 375, 768, 1440 px, light and dark | no horizontal scroll, Geist loaded, no contrast defects |
| A3 | Sign up a new user as A | lands on `/azure` signed in; session cookie is HttpOnly, Secure, `__Host-` |
| A4 | Submit `https://example.org/` | 201; status progresses to complete; verdict is dangerous or unknown, never "safe" |
| A5 | Submit a known Web Risk test URL | verdict dangerous with evidence item |
| A6 | Submit private/IP/localhost/credentials URL; 400x "é" path | rejected 400, no scan row |
| A7 | User B lists history and opens A's scan ID | B sees none of A's scans; direct read returns 404 |
| A8 | Sign out | cookie cleared, session revoked server-side, back button cannot read history |
| A9 | Let the session expire / revoke in DB while page is open | within ~60 s banner "Your session ended", scan and history cleared |
| A10 | Block local storage; choose Dark | applies for the visit, no errors |
| A11 | Choose Dark, reload, open welcome page | dark persists on both pages |
| A12 | Keyboard only: tab through header, form, history | visible focus on every control; screen-reader names present |
| A13 | Response headers on `/azure` and APIs | no-store on APIs, nosniff, same-origin CSP, frame-ancestors none, Referrer-Policy same-origin (asserted by `test-security-headers.mjs`; `no-referrer` would make browsers send `Origin: null` on the logout form and break sign-out) |
| A14 | Web Risk key search in logs and URLs | key absent (header-only) |

## Automated evidence available now
Offline suites (oidc, transport, state, session, callback, scans, history, UI, routing, IaC), `tsc`, lint (0 errors), production build with bundled fonts, real standalone-server checks, and GitHub CI (Docker image, real-container smoke, reverse-proxy origin tests, Bicep compile).

## Not yet exercised
Live Entra sign-in, real PostgreSQL session and RLS, Web Risk live calls, Azure deployment. These need the founder-run preconditions above.
