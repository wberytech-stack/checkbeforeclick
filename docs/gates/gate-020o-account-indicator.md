# Gate 020O: show who is signed in (Security Center account menu)

Date: 2026-12-18. Branch `gate-020o-account-indicator`, from `master` at `79a88f1`. Draft PR into `master`. The founder started this gate on 2026-12-18 ("let us do it"). That answered the recommendation to show an initials avatar, put the email in a menu opened on click, and store no new data.

Nothing was deployed. There is no migration, no dependency change and no Azure action.

## Problem

After the S9 cutover the founder signed in and could not tell which account was in use: the header showed only "Sign out". The session status endpoint returned only `{ authenticated }`, by design.

## Design

- **Server.** `src/server/auth/azureSessionStatusRoute.ts`: for a live session only, the response is `{ authenticated: true, account: { name, email } }`.
  - The values are read in the **same** tenant-scoped transaction, after `set_config`, keyed by the DB-derived user ID: `users.full_name` and the newest `user_identities.email`.
  - Row-level security already limits `users` to the tenant and `user_identities` to the user themselves (migration 005, `user_identities_self_select`). `cbc_app` already had `SELECT` on both tables.
  - **Nothing new is stored:** `app_sign_in` already saves these at sign-in.
  - Unexpected values become `null`: control characters are stripped, oversize values and non-email strings are dropped, and more than one row counts as no profile. It never returns user, organization or identity IDs, the role, issuer, subject, expiry or digests.
  - A signed-out response still runs no profile query, and an account-query failure is a sanitized 503, as before.
- **Client parser.** `src/client/azureSessionUi.ts`:
  - `parseSessionStatus` accepts exactly `{ authenticated }` or `{ authenticated: true, account: { name, email } }`. Anything else is still "unknown" and never signs a user out.
  - New `parseSessionAccount`, which is just as strict, and `accountInitials`. The initials come from the first and last words of the name, then the email's local part, then "?". They keep non-Latin letters.
- **UI.**
  - New file `app/azure/AccountMenu.tsx`. The header shows only an initials avatar, so the full email is not on screen during screen sharing.
  - A click opens a menu with "Signed in as", the name, the email, "Signed in with Microsoft" and Sign out. Escape or a click outside closes it.
  - Accessibility: `aria-expanded` and `aria-controls`, and focus returns to the button on Escape.
  - `app/azure/page.tsx` keeps the account in state, clears it on sign-out, and uses the menu in place of the bare Sign out button.

## Validation (offline)

| Command | Result |
| --- | --- |
| `tsc --noEmit -p tsconfig.json` | clean |
| `test-session-status-route.ts` | `19 passed, 0 failed` (was 14). New: S03b, the account read runs after the tenant context in the same transaction with only the user ID; S12-S15, the null and sanitizing cases, and no profile query when signed out; S11 account-query failure is a 503 that leaks nothing. S02 now also checks that injected ID, role and organization columns never reach the body |
| `test-session-ui.ts` | `40 offline assertions passed`. New: account bodies, 9 malformed shapes (each is "unknown" and gives no account), a malformed account never signs a user out, initials cases. The first run failed: an extra top-level key was accepted by `parseSessionAccount`. Fixed by requiring the exact top-level keys |
| The other `azure-oidc-validate` Node suites (oidc, transport, state, callback, session, identity, login, logout, tenant session, scan read, create and history, UIs, theme, security headers, routing, IaC, hosting safety 289/0, auth limiter) | all pass |
| `eslint` on the changed files | 0 errors. 1 warning in `app/azure/page.tsx:135`, the same one as before this change |
| `CBC_AZURE_ONLY_MODE=1 npm run build` | passes |

## Not exercised

- `check-inventory-output.mjs` locally. It needs the PowerShell collector run against the fake `az` first, it is unrelated to this change, and CI runs it.
- A visual check in a browser: the session needs the live database. The founder checks after the deployment.
- An Entra token without `name` or `email` claims. The menu then shows "Your CheckBeforeClick account", with "?" initials if both are missing.

## Deploying (founder-only, after the merge)

1. **Build.** The agent may build `cbc-azure-web` from the merge commit on `master` (record item 3).
2. **Deploy.** The founder deploys that image digest. Either:
   - image only: `az containerapp update … --image …@sha256:<digest>`, which keeps the custom domain binding; or
   - from the template, **only after PR #87** (certificate name in the profile) **is merged**, with `--component web-cutover` passing.
