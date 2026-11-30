# Authenticated Azure inventory and live acceptance sequence (DRAFT, nothing executed)

No agent has an authenticated Azure/Entra session (AGENTS.md 8, 20). Every step below is performed by the founder or an approved operator; the agent verifies pasted
evidence offline. Authorization for these steps is the founder's 2026-11-02 scoped statement (recorded in `docs/gates/gate-008a-scan-outbox.md`); each stage still needs the
approval named in the manifest. Stop at the first failed acceptance criterion.

## Step 0: authenticated read-only inventory
1. `az login` as the founder; `az account set` to the intended subscription.
2. `bash scripts/azure-hosting/inventory-readonly.sh ./cbc-inventory` (guarded by `test-inventory-readonly.mjs`: show/list only, no secret values). Add E9 (cost) from Cost Management.
3. Keep the directory out of the repository. Provide the agent only the files you are comfortable sharing; it fills `infra/azure/cleanstart/cutover-profile.json` and runs
   `scripts/azure-data/check-cleanstart-whatif.mjs` and `check-deployment-name-collisions.mjs` offline.
Accept: tenant/subscription match; the 8 protected resources exist unchanged; Key Vault is RBAC mode; PostgreSQL 16 with Entra auth; `cbc_cleanstart` absent; no unknown deployments.

## Stages (each separately approved; evidence kept locally)
| Stage | Action | Accept when |
| --- | --- | --- |
| S1 | Merge #58 then #59 (after Release-path steps B/D, `release-path-exact-changes.md`), build the image by digest through `azure-deploy.yml` (build only) | CI green on merged SHA; digest recorded |
| S2a/S2 | Private-network and web what-if (008D/008E) | guard accepts and a human reviews |
| S4a | PostgreSQL clean-start steps 1-6 (008D section 5): roles `cbc_app`, `cbc_worker`, migrations **001-011 in order**, then `scripts/azure-data/verify-schema-011.sql` must pass before any app or worker starts | `azure-runtime-preflight.mjs` passes on `cbc_cleanstart` (now also asserts 011 surfaces) |
| S3 | Apply web (`minReplicas` 0 -> 1 for the test), revision ready | `/api/healthz` 200; legacy app unchanged |
| S5 | Real sign-in, new accounts A and B | each gets an organization; cookie `__Host-cbc-session` HttpOnly/Secure; logout revokes (cookie cleared, `auth_sessions.revoked_at` set, replay 401) |
| S6 | Scans | A: 201 -> pending -> result, never "safe" from a miss; B gets 404 on A's scan and sees none of A's history; submit 11 rapidly -> 429 with Retry-After and no extra rows |
| S6b | Tier 0 header verification | run the procedure in `tier0-auth-abuse-protection.md`; only then may per-client keying be enabled (separate IaC approval) |
| S7 | Worker what-if, apply, **one** run with the budget caps at defaults | one leased scan completes; at most 1 paid call; budget row shows 1 unit; with the daily cap temporarily 0 the scan stays pending with **0 calls** and attempt count 0 |
| S7b | Recovery drill | stop the job mid-run (or let a lease lapse): scan is retried after the lease, never double-completed; a scan left unprocessed > 3600 s becomes `failed/unknown` on the next submission or run |
| S8 | Cost check after 7 days | run rate matches `staging-release-candidate.md`; scale-to-zero observed |
| S9 | Custom domain / cutover | S5-S8 green and separate founder approval |

## Performance and truthfulness (measured, not asserted)
`scripts/azure-hosting/measure-live-performance.mjs` (offline-tested) records p50/p95/max for page load (TTFB, LCP), authentication entrypoint, session check, scan submission and verdict delivery, with targets in `operator-checklist.md` stage 7; interactive Entra sign-in is timed by hand. Queue-delay and budget-exhaustion wording is checked per the same stage. The single operator checklist is `operator-checklist.md`.

## Customer-journey acceptance (after S5-S7)
Run cases A1-A14 of `customer-acceptance-plan.md` on the real origin at 375/768/1440 px in light and dark; attach screenshots under `docs/design/validation/` only if they contain no real identities.

## Evidence the agent can check offline
`check-cleanstart-whatif.mjs` (what-if JSON), `azure-runtime-preflight.mjs` outputs, `test-staging-auth-journeys` fixtures, preflight and inventory files. Anything not supplied is reported "not exercised".
