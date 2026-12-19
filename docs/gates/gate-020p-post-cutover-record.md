# Gate 020P: post-cutover record and security acceptance tests

Date: 2026-12-18. Branch `gate-020p-post-cutover-record`, from `master` at `bb2c7b2`. Docs-only. Draft PR into `master`.

The founder approved this on 2026-12-18 ("ok"). That answered the proposal that Claude Code take item 1 (the security acceptance test steps) and item 2 (this record and the `state.yaml` update), with ChatGPT reviewing.

## 1. Log since Gate 020N (section 20A item 5)

All times are UTC on 2026-12-18. Record: `docs/authorizations/2026-12-17-azure-cutover.md`.

| Step | Who | Command or action | Result |
| --- | --- | --- | --- |
| Entra redirect URI | Founder | External ID tenant `af19f0c2-…`, app `cbc-azweb-staging` (`a92a9678-…`), Authentication, Web: added `https://checkbeforeclick.com/auth/callback`. The first attempt was in the wrong tenant (`c1ee93a7-…`, Default Directory) | Founder screenshot: both Web redirect URIs listed. Sign-in reached Microsoft's "Do you trust checkbeforeclick.onmicrosoft.com?" prompt, then returned signed in |
| Scan on the public domain | Founder | Submitted `https://conference.gov.nu.ca/` on `https://checkbeforeclick.com/azure` at about 16:00 | Complete, risk "Unconfirmed" (founder screenshot of the history). The worker run `caj-cbc-urlworker-cc-001-29960165` (16:05:00-16:05:42, Succeeded) took it |
| Worker runs | Agent, read-only (item 1) | `az containerapp job execution list` | Every run from 15:35 to 16:05 Succeeded, every 5 minutes |
| PR #87 | Founder approval, agent merge | `gh pr merge 87 --merge --admin --match-head-commit f4a3324…` | `cd9d98b` |
| PR #88 (Gate 020O) | Founder approval, agent merge | `gh pr merge 88 --merge --admin --match-head-commit e1cfa4f…` | `bb2c7b2` |
| Web image build | Agent (item 3) | `az acr build -r crcbcprodcc001 -f Dockerfile.azure-web -t cbc-azure-web:bb2c7b276f4c2eb50f35d887315dc206623d4094 .`, from a clean worktree at `bb2c7b2` | Run `cx6` Succeeded 16:56:38-16:58:57; digest `sha256:aefa829f499b91321248aed796d041c7960c9757a1a80868f5689d6852283c95` |
| Web deploy | **Founder** | `az containerapp update -g rg-cbc-prod-canadacentral-001 -n ca-cbc-azweb-cc-001 --image …@sha256:aefa829f…` | Revision `--0000004`, 17:06 |
| Post-check | Agent, read-only (items 1 and 5) | `az containerapp show`, `revision list`; HTTPS GETs | `--0000004` Healthy, 100% traffic, `RunningAtMaxScale`. Image `aefa829f…`. The non-secret env values are unchanged (origin `https://checkbeforeclick.com`, issuer, client ID, database URL, `AZURE_CLIENT_ID 449f98e5-…`). `minReplicas` 1. Binding `SniEnabled`. `/api/healthz` 200, `/azure` 200, `/_next/image` 404, `/api/scan` 404, `/api/azure/session` `{"authenticated":false}` without a cookie |
| Worker image | Agent, read-only (item 1) | `az containerapp job show --query …image`; `az acr manifest list-metadata -n cbc-azure-worker` | The worker still runs `cbc-azure-worker@sha256:95fa7fa6…5427`, tag `d43dc43`: not rebuilt from `master` |
| Log Analytics query | Agent | `az monitor log-analytics query` | **Not run.** It needs the `log-analytics` CLI extension, and installing extensions is outside the record. Nothing was installed |

**Rollback image for the web app:** `sha256:f29b25364bb44561dfbd20712b3218881663fb617f18fcd177a7f8fe30911a2e`. The last template deployment, `cbc-azweb-cutover-20261218`, records `f29b2536…`, so any later template deployment must pass `webImageSha256=aefa829f…` explicitly.

## 2. Security acceptance tests (founder, about 15 minutes)

These close S9 entry criteria 2 and 3 of section 5, which were waived only for the cutover. Use a normal window for account A, your existing account. Use a **private window** for account B, a new account.

### T1. New-account sign-up (runbook section 5, check 2)

1. In a private window, open `https://checkbeforeclick.com/azure` and click **Sign in or create account**.
2. Sign up with an email that has never been used with CheckBeforeClick.
3. **Pass:**
   - you return to `/azure` signed in;
   - the account menu shows the new account;
   - Recent scan history is **empty**;
   - in the browser's developer tools (Application, then Cookies, then `https://checkbeforeclick.com`), the cookie `__Host-cbc-session` exists with **Secure** and **HttpOnly** set.
4. Note whether the "Do you trust checkbeforeclick.onmicrosoft.com?" prompt appeared for the new account.

### T2. Account B cannot open account A's scan (S5/S6)

1. **Account A** (normal window): in Recent scan history, click **Inspect** on any scan. Copy the **Scan ID** at the bottom of the Investigation panel.
2. **Positive control, account A:** open `https://checkbeforeclick.com/api/azure/scans/<scan ID>`. **Expect** JSON with that scan (HTTP 200).
3. **Account B** (private window, signed in as the T1 account): open the same address. **Pass:** `{"error":"Scan not found"}` with HTTP **404**, and none of account A's data.
4. **Signed out** (a second private window, not signed in): open the same address. **Pass:** `{"error":"Unauthorized"}` with HTTP **401**.
5. Optional: change one character of the ID in account B. **Pass:** still 404. A malformed ID gives 400.

### T3. Rate limit returns 429 with Retry-After

Do this as **account B**, so your main account is not held up afterwards.

1. **The limits**, from `src/server/data/azureScanAdmission.ts`:
   - 10 scans per user per minute;
   - 10 pending or processing scans per organization;
   - 60 scans per organization per hour.
2. Submit 11 scans within one minute by clicking **Analyze URL** repeatedly with different harmless URLs, for example `https://example.com/1` to `https://example.com/11`.
3. **Pass:** the 11th submission shows "You have reached the scan limit for now … Try again in about …". That wording appears only on HTTP 429, and the wait comes from the `Retry-After` header. To see the header itself, open developer tools, then Network, then the failed `scans` request, then Response Headers: `retry-after` is present.
4. **Cost and queue.** Each accepted scan uses one paid Google Web Risk call, within the 96-a-day cap. With batch size 1 the worker needs about 50 minutes to drain 10 queued scans, and while they wait the worker runs nothing else.

### Report back

For each of T1, T2 and T3: pass or fail, plus a screenshot of any failure. The agent records the results in a follow-up docs PR.

## 3. State changes (`.agents/state.yaml`)

| Entry | Change |
| --- | --- |
| `snapshot_date` | 2026-12-18 |
| `blockers.tls-unverified-on-master` | Resolved: verified TLS is on `master` (`src/server/db/config.ts:98`, via #59) |
| `blockers.azure-code-not-on-master` | Web resolved (live image built from `bb2c7b2`); worker still on the `d43dc43` image (`open_worker_only`) |
| `blockers.s9-cutover-gaps` | Resolved: cutover done; 020M, #87 |
| `blockers.post-cutover-acceptance` | New, open: the ten open items, including T1-T3 above, the 7-day cost check, the 020A findings, firewall R3, Vercel and Supabase retirement, the per-client abuse limiter, sign-in branding, design acceptance, and the penetration and load tests |
| `gates` | 020M, 020N, 020O merged; 020P in progress |
| `unverified` | Public DNS no longer points at Vercel; Vercel's retirement is not yet recorded, so AGENTS.md section 20 still applies |

## Validation

- `node scripts/state-reconcile/cli.ts --check`: `"state": "consistent"`, after one `--write` that only reflowed the new multi-line entry into the canonical one-paragraph form.
- `node scripts/state-reconcile/test-reconcile.ts`: 22 passed, 0 failed.
- `node scripts/orchestrator/test-orchestrator.ts`: 21 passed, 0 failed.
- `state.yaml` parses with `yaml`.
