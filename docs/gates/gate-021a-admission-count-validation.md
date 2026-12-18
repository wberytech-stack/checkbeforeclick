# Gate 021A: reject malformed scan admission counts

## Scope and authority

The founder directly requested that Codex work with Claude to close security,
capacity and premium-design gaps, owning the work end to end. Coordination:
[issue #89](https://github.com/wberytech-stack/checkbeforeclick/issues/89).
This first gate has one purpose: make the existing admission-control boundary
reject malformed PostgreSQL count representations before creating a scan.

Base: verified master `bb2c7b276f4c2eb50f35d887315dc206623d4094`.
Branch: `feat/gate-021a-admission-count-validation`.
Codex prepared this narrow fix and independent review; Claude can review and
continue subsequent gate-sized implementation through the shared issue.
No merge, deployment, live database, Azure, secret, dependency or spend change.

## Problem and resulting behavior

`Number(value)` admitted empty or whitespace count strings as zero. JavaScript
numeric notation such as `0x0` and `0e0` was accepted as well, contrary to the
route's fail-closed malformed-database-output contract. PostgreSQL COUNT int8
normally arrives as canonical decimal text, so this is defensive validation,
not a demonstrated external exploit or tenant-isolation failure.

The parser now accepts canonical nonnegative decimal strings or nonnegative
safe integer numbers. Blank, padded, signed, fractional and alternate-base or
exponent strings fail. The existing safe-integer check still rejects overflow.
Malformed output causes the actual create-route handler to return 503, roll
back the transaction and never call scan creation. Valid counts, limits, SQL,
locking and Retry-After behavior are unchanged.

## Changed files

- `src/server/data/azureScanAdmission.ts`
- `scripts/azure-auth/test-scan-create-route.ts`
- This gate document
- `.agents/state.yaml`: register this gate only

## Validation

Executed on Node 24.14.0, using the existing lockfile, with no lifecycle scripts:

- Before the parser fix: the new route regression failed (`201 !== 503`),
  with 53 passed / 1 failed. This reproduced the defect.
- After the fix: scan creation **54 passed, 0 failed**, including 45 malformed
  counter/value combinations and six valid numeric/string cases. Command:
  `node --import ./scripts/azure-auth/resolve-ts.mjs --conditions=react-server --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/azure-auth/test-scan-create-route.ts`.
- Independent reviewer reran the same suite: **54 passed, 0 failed**, inspected
  the diff and probed line-terminator/alternate-number representations; no blocker.
- Adjacent offline route suites: tenant session **20/0**, scan read **33/0**,
  history **24/0**, session status **19/0**. These use fake database boundaries;
  they do not prove live RLS or live ingress behavior.
- `tsc --noEmit`, targeted ESLint and `git diff --check`: exit 0.
- Full Azure-only production webpack build: exit 0; compilation, TypeScript and
  14/14 static pages succeeded. Command: `CBC_AZURE_ONLY_MODE=1 NEXT_TELEMETRY_DISABLED=1 npm run build -- --webpack` (variables set in PowerShell).
- Disposable PostgreSQL rerun: not exercised in this session. Docker engine
  discovery failed with HTTP 500; no cluster or live database was accessed.

## Evidence discrepancies and remaining work

The existing state snapshot still describes Azure code as unmerged, while git
shows PR #59 merged. The S9 cutover log also postdates the snapshot. Those broader
reconciliation items are reported here, not silently rewritten by this gate.

Issue #89 tracks independent live acceptance, capacity, premium UX and operational
hardening. This change does not close those items or certify the deployed image.
Code defaults permit 60 submissions per organization per hour; the batch-one,
five-minute worker cadence nominally drains 12 globally per hour. This capacity
mismatch needs measurement and an explicit deployment/cost decision separately.

## Rollback

Before merge, leave this draft branch unmerged. After a separately approved
release, reverting this gate restores the previous parser without any schema or
data rollback. That would also restore its permissive malformed-count behavior.
