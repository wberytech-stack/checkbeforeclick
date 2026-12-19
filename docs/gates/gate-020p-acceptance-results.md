# Gate 020P: security acceptance test results (T1-T3)

Date: 2026-12-19. Branch `gate-020p-acceptance-results`, from `master` at `bb2c7b2`. Draft PR into `master`. Docs only. The founder approved recording these results on 2026-12-19 ("Record in docs PR").

This records the founder-run tests T1-T3 defined in `docs/gates/gate-020p-post-cutover-record.md` section 2 (PR #92, not yet merged), run on `https://checkbeforeclick.com`. Claude Code guided the run, drove the built-in browser for parts of it, and made the signed-out requests. The founder typed every email, password and code. Nothing was deployed or changed.

Accounts are described, not named, because this repository is public:

- **Account A**: the founder's existing account. It owns scan `f8af77b4-fb2c-4c26-9c97-88410f500232` (complete, created 2026-12-18).
- **Account B**: a new account the founder created for this test on 2026-12-19, with an email never used before with CheckBeforeClick.

## Results

| Test | Check | Observed | Result |
| --- | --- | --- | --- |
| T1 | New-account sign-up (account B, private window) | Returned to `/azure` signed in; the account menu showed account B's email; Recent scan history empty; cookie `__Host-cbc-session` present with Secure and HttpOnly (founder-checked in developer tools). The "Do you trust checkbeforeclick.onmicrosoft.com?" prompt did **not** appear | **PASS** |
| T2 positive control | Account A opens `/api/azure/scans/<scan ID>` | HTTP 200 with that scan and its evidence (Claude Code, built-in browser, signed in as A) | As expected |
| T2 | Account B opens the same address | `/api/azure/session` returned `authenticated: true` with account B's email; the scan address returned `{"error":"Scan not found"}` (founder, private window) | **PASS** |
| T2 | Signed out, same address | `401 {"error":"Unauthorized"}` (Claude Code, `curl` with no cookie) | **PASS** |
| T2 optional | Signed out, ID with one character changed | `401 {"error":"Unauthorized"}` | **PASS** |
| T3 | 11 scan submissions within one minute as account B | Founder-reported: submissions 1-10 returned 201 `pending`; submission 11 returned 429 with a `retry-after` value | **PASS** (founder-reported) |

## How T3 was run

The founder ran this in the browser console of the private window signed in as account B, on `https://checkbeforeclick.com/azure`. It sends the same request as the page's **Analyze URL** button (`app/azure/page.tsx`), one at a time, and stops at the first non-201 response:

```js
for (let i = 1; i <= 11; i++) {
  const r = await fetch("/api/azure/scans", {
    method: "POST", credentials: "same-origin", cache: "no-store",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ input_type: "url", raw_input: `https://example.com/${i}` }),
  });
  console.log(i, r.status, "retry-after:", r.headers.get("retry-after"), await r.text());
  if (r.status !== 201) break;
}
```

The limit hit is the per-user limit of 10 scans per minute (`ADMISSION_LIMITS.perUserPerMinute`, `src/server/data/azureScanAdmission.ts`). The 10 accepted scans each use one paid Google Web Risk call, within the 96-a-day cap, and take about 50 minutes for the worker to drain.

## Observations (no change made)

- **Signing in reached the wrong account three times.** Three attempts meant for account B ended signed in as account A: two in the built-in browser and one in the private window. In the private window the founder found the browser had filled in account A's email. The two built-in-browser cases were most likely the same, or the Microsoft session left over after signing out of CheckBeforeClick (open item 5 of `post-cutover-acceptance`). The app is not the cause: `app_sign_in` (migration 005) links a sign-in only by verified issuer and subject, never by email, and an unseen subject always gets a new user and organization. This makes the sign-out item more pressing, because a person can easily act as the wrong account.
- **Display name.** The account menu and `/api/azure/session` show the name `unknown` for both accounts: the ID token carries no usable display name. Cosmetic.
- **Malformed ID, signed out.** `/api/azure/scans/not-a-uuid` returned a plain `404 Not Found`, apparently before the route handler. The handler's own malformed-ID response (400) was not exercised.

## Effect on `.agents/state.yaml`

Items (1), (2) and (3) of `blockers.post-cutover-acceptance` are met. That blocker is added by PR #92, which is not merged, so this PR does not edit `state.yaml`. When #92 merges, the reconciliation should mark items 1-3 done with this document as evidence. The other items stay open.
