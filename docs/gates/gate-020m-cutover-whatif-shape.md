# Gate 020M: the cutover guard accepts the real what-if shape (S9 step 4.3)

Date: 2026-12-18. Branch `gate-020m-cutover-whatif-shape`, from `master` at `5a0d3ca`. Draft PR into `master`. Founder approved starting this gate on 2026-12-18 ("approve them all", answering the question that named gate 020M, the waiver of three entry criteria, and `minReplicas` 1).

**Nothing was deployed or changed in Azure.** The agent ran read-only `show` calls and a `what-if` (authorization record `docs/authorizations/2026-12-17-azure-cutover.md`, item 1), logged below.

## Goal

The step 4.3 what-if of `azure-only-web.bicep` was refused by `--component web-cutover`. Gate 020F had predicted this ("Not verified: the real what-if shape of a `Modify`"): the fixtures followed the documented delta format, and real output differs. The fix is a reviewed change to the guard, never overriding it.

## What the real what-if showed (2026-12-18)

The parameters were the step 4.3 values:

- `publicOrigin=https://checkbeforeclick.com`;
- `minReplicas=1`;
- `customDomainName=checkbeforeclick.com` and `customDomainCertificateName=''`;
- `webImageSha256=f29b25364bb44561dfbd20712b3218881663fb617f18fcd177a7f8fe30911a2e`, the live image.

The template was compiled from `master` at `5a0d3ca`.

| Change | Kind |
| --- | --- |
| `customDomains` Create (`checkbeforeclick.com`, `Disabled`), origin env value, `minReplicas` 0 → 1 | **Intended** |
| `registries.0.server`, `secrets.0-2.keyVaultUrl`, `containers.0.image`, `env.10.value` (`AZURE_CLIENT_ID`): literal → unresolved `reference()` expression | What-if noise: same value |
| 4 role assignments (AcrPull on the registry, Key Vault Secrets User on the 3 secrets): `principalId` live GUID → unresolved reference to `id-cbc-azweb-cc-001`; `principalType` NoEffect | What-if noise: same principal |
| Delete of `ingress.traffic` (`[{latestRevision: true, weight: 100}]`), `maxInactiveRevisions` (100), `workloadProfileName` (`Consumption`), `runningStatus` (`Running`) | Azure defaults or status the template does not state |

The noise was checked read-only against `az identity show` for `id-cbc-azweb-cc-001`:

- its principal ID is `bc547798-548a-4d83-9987-894966dedc16`, which equals the live `principalId` of all 4 role assignments;
- its client ID is `449f98e5-513d-43b2-a4d4-767f540b898c`, which equals the live `AZURE_CLIENT_ID`.

## Changed files

- `scripts/azure-data/check-cleanstart-whatif.mjs`
- `scripts/azure-data/test-cleanstart-whatif.mjs`
- `docs/azure/s9-cutover-runbook.md`: the guard commands for step 4.3 and the section 6 rollback now pass `--compiled-template` and `--principal-id`.
- `docs/gates/gate-020m-cutover-whatif-shape.md` (this file)
- `.agents/claude-handoff.yaml`

## Design

These rules apply to `web-cutover` and `web-rollback` only. Every other mode is unchanged.

1. **`webModifyShapeAllowed`**. Each rule accepts one delta leaf, and only when its `before` is the exact literal that the expression resolves to:
   - `registries.0.server`: a Modify from `<registry>.azurecr.io` to the profile registry's `loginServer` expression;
   - `secrets.N.keyVaultUrl` for N = 0, 1 or 2: a Modify from that secret's literal URL to the expression for the same secret;
   - the `AZURE_CLIENT_ID` env value: a Modify from a GUID to exactly `[reference('<web identity ID>', '2023-01-31').clientId]`;
   - a Delete of `ingress.traffic`, only from `[{latestRevision: true, weight: 100}]`;
   - a Delete of `maxInactiveRevisions`, only from 100;
   - a Delete of `workloadProfileName`, only from `Consumption`;
   - a Delete of `runningStatus`, which is read-only status.

   The predicted app is still checked in full by `checkWebApp`, as before: the identity, registry, secrets, environment, ingress, env allowlist, image digest, origin and scale.
2. **`webRoleRefreshProblems`**. A Modify of a role assignment is accepted only when all of these hold:
   - it is one of the 4 expected (scope, role) pairs;
   - its role is unchanged;
   - its live `principalId` equals `--principal-id`, the web identity's principal ID from read-only `az identity show`;
   - its new value is bound to `id-cbc-azweb-cc-001`, checked by the existing `principalBinding`;
   - `principalType`, if present, is `ServicePrincipal`;
   - its delta holds only that `principalId` Modify, plus `principalType` as NoEffect.
3. **`--principal-id`** is now accepted by `web-cutover` and `web-rollback`, and must be a GUID. It is required whenever a role assignment shows a Modify.
4. **`flattenDelta`** now keeps each leaf's `before` and `after`.

The image leaf needed no new rule: a Modify of `containers.0.image` was already allowed, and `checkWebApp` proves the digest.

## Validation (offline)

| Command | Result |
| --- | --- |
| `node scripts/azure-data/test-cleanstart-whatif.mjs` | `393 passed, 0 failed` (364 before). New: M01-M02 positive (real-shape cutover and rollback), M10-M32 negatives, each run against both modes, M40-M43. Each negative's refusal message was printed and checked against its intended reason. C43 and K42 now test a non-GUID `--principal-id`, since a GUID is now allowed |
| `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/azure-hosting/test-hosting-safety.ts` | `289 passed, 0 failed` |
| `node scripts/azure-data/test-schema-evidence.mjs` | `40 passed, 0 failed` |
| `node scripts/azure-data/test-cleanstart-deployment-contract.mjs` | passed (13 web and 6 worker env bindings, 12 detected regressions) |
| `node scripts/azure-auth/test-azure-web-iac.mjs` | 46 contract checks, 17 safety mutations |
| `node scripts/azure-data/validate-compiled-iac.mjs --self-test` | 2 positive fixtures, 22 negative mutations |
| `check-cleanstart-whatif.mjs --compiled-drift` on freshly compiled web, worker and network templates | match |
| Guard on the **real** step 4.3 what-if, with `--compiled-template` and `--principal-id bc547798-…` | `clean-start what-if accepted for web-cutover (enabled=true)`. Before this gate it was refused, with 4 role-assignment and 9 property problems |

## Agent Azure actions (record 2026-12-17, item 1; founder's sign-in)

| Command | Target | Result |
| --- | --- | --- |
| `az account show` | sign-in | subscription `62396a6e-…` and tenant `c1ee93a7-…` match the record |
| `az containerapp env show … --query staticIp, customDomainVerificationId` | `cae-cbc-azweb-cc-001` | static IP `20.175.198.217`, verification ID recorded in the handoff |
| `az containerapp show` (read-only) | `ca-cbc-azweb-cc-001` | revision `--0000002`, image `f29b2536…`, `minReplicas` 0, no custom domains |
| `az containerapp env certificate list` | `cae-cbc-azweb-cc-001` | no certificates |
| `az deployment group what-if --template-file infra/azure/hosting/azure-only-web.bicep --parameters @cutover-params.json --no-pretty-print` | `rg-cbc-prod-canadacentral-001` | Succeeded; the changes are in the table above. Output kept outside the repository |
| `az identity show --query principalId / clientId` | `id-cbc-azweb-cc-001` | `bc547798-…` / `449f98e5-…` |

Public DNS, read-only:

- `checkbeforeclick.com` A records `216.198.79.1` and `64.29.17.1` (Vercel), TTL about 300 seconds, on Cloudflare name servers;
- `www.checkbeforeclick.com` has no record;
- `asuid.checkbeforeclick.com` has no record yet.

## Founder decisions recorded (2026-12-18)

The founder approved these on 2026-12-18:

- **Waived for today's cutover**, from S9 runbook section 1:
  - entry criterion 1, the 7-day S8 cost check;
  - entry criterion 2, the S5/S6 browser and API checks;
  - entry criterion 5, the Gate 020A findings.
- **`minReplicas` 1** at cutover (decision P8).

## Not verified

- That Azure keeps traffic, `maxInactiveRevisions` and `workloadProfileName` at the same values after the deployment. This is expected, since they are defaults. The read-only post-check after step 4.3 confirms it.

## Out of scope

- The deployment itself (step 4.3), DNS, Entra, and the certificate. All are founder-only.
- Vercel's retirement, which is its own docs-only gate after a stable cutover (runbook section 7).
