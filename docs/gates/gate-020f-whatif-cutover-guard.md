# Gate 020F: cutover mode of the clean-start what-if guard (S9 runbook gap G1)

Date: 2026-12-17. Branch `gate-020f-whatif-cutover-guard`, from `gate-008b-azure-oidc-foundation` at `f57b3aa`. Draft PR into `gate-008b-azure-oidc-foundation`. **Nothing was run against Azure.**

## Goal

Gap G1 of `docs/azure/s9-cutover-runbook.md` (on `master`): `scripts/azure-data/check-cleanstart-whatif.mjs` accepts only `Create` for the web component, requires `minReplicas` 0, and requires `publicOrigin` to equal the default domain pinned in `infra/azure/cleanstart/cutover-profile.json`. Runbook step 4.3 is a `Modify` of the existing app with a new origin, and possibly `minReplicas` 1. This gate adds a cutover mode that accepts exactly those changes and nothing else.

## Changed files

- `scripts/azure-data/check-cleanstart-whatif.mjs`: the new `--component web-cutover`, `checkWebCutover`, `flattenDelta`, and validation of the profile's `cutover` section.
- `infra/azure/cleanstart/cutover-profile.json`: the new `cutover` section. The `web` section is unchanged, so `--component web` still checks the original default-domain deployment.
- `scripts/azure-data/test-cleanstart-whatif.mjs`: 37 new tests (C01-C54).
- `docs/gates/gate-020f-whatif-cutover-guard.md` (this file).

## Design

The profile gets a new section:

```json
"cutover": { "customDomainName": "checkbeforeclick.com", "publicOrigin": "https://checkbeforeclick.com", "customDomainCertificateName": "", "minReplicas": 1 }
```

`publicOrigin` must be exactly `https://<customDomainName>`. The hostname must be lower-case and must not be the default Azure domain. `minReplicas` is 0 or 1; it is 1 per decision P8, which the founder confirms before use. The certificate name stays `''` for the first deployment and is filled in once the managed certificate exists.

`--component web-cutover --enabled true --image-digest <hex> [--compiled-template <web.arm.json>]` accepts a what-if only when all of these hold:

1. The what-if succeeded, with no unevaluated changes, non-Info diagnostics or secret-looking material. Every change is inside the resource group, and no resource ID appears twice.
2. Exactly one change is not `NoChange`/`Ignore`: a **`Modify`** of `ca-cbc-azweb-cc-001`. No `Create` and no `Delete` of anything, including role assignments.
3. The web identity is present and unchanged.
4. The predicted app passes **every existing web-app invariant**, with the cutover origin and replica count substituted: the identity, registry, the three Key Vault secrets, the new environment, HTTPS-only ingress on 3000, the environment-variable allowlist and values, and the approved image digest.
5. There is exactly one custom-domain binding, for the profile's hostname. It is `Disabled` with no certificate while the certificate name is `''`; otherwise it is `SniEnabled` on `<new environment>/managedCertificates/<name>`.
6. **A property allowlist over the what-if `delta`.** Every changed leaf property must be one of:
   - `properties.template.scale.minReplicas`;
   - `properties.template.containers.0.image`;
   - the `value` of the `CBC_AZURE_PUBLIC_ORIGIN` entry;
   - `properties.configuration.ingress.customDomains` (Create or Modify, never Delete).

   `NoEffect` entries are ignored. Anything else is refused, and so is a `Modify` with no delta.
7. `--principal-id` is refused, since no role assignment may change.

The plain `--component web` still refuses this what-if (test C44).

## Validation (offline, this branch)

- `node scripts/azure-data/test-cleanstart-whatif.mjs`: `=== Gate 008D clean-start what-if guard: 273 passed, 0 failed ===`. The base branch had 236; the 37 new tests are:
  - 3 positive: profile, Disabled cutover, SniEnabled redeploy;
  - 24 negative what-ifs, each confirmed to fail for its intended reason;
  - 5 option refusals;
  - 5 profile refusals.
- `node scripts/azure-data/test-schema-evidence.mjs`: 40 passed, 0 failed.
- `node scripts/azure-data/test-cleanstart-deployment-contract.mjs`: passed.
- **Pre-existing, not caused by this gate:** `node scripts/azure-data/test-worker-job-iac.mjs` fails locally on Windows (two regex guards) on the unchanged base branch as well; CI `data-plane-validate` passed on `gate-008b-azure-oidc-foundation` (2026-12-17). Likely CRLF line endings in the local checkout.

## Not verified

- **The real what-if shape of a `Modify`.** The fixtures follow the Azure CLI `delta` format (`path`, `propertyChangeType`, `children`). Real output may list other properties as `Modify` even when they don't change (for example the masked secrets). The guard then **refuses**, which is fail-closed. The fix is a reviewed change to the allowlist, never `--force`.
- Whether real what-if output shows `certificateId` as a literal ID (accepted) or an unresolved `resourceId()` expression (refused).

## Related gap found (not fixed here)

**The worker guard has the same limit.** `--component worker` accepts only a `Create` of the job. Redeploying the worker with an image rebuilt from `master` (runbook G3) is a `Modify` and will be refused. It needs a `worker-image-update` mode in its own gate; see the G3 plan (Gate 020G).

## Out of scope

- Any Azure, DNS, Entra or certificate action.
- The template change (G2, Gate 020E, PR #75), which this mode expects to be merged first.
