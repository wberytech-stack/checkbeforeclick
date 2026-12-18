# Gate 020K: rollback mode of the clean-start what-if guard

Date: 2026-12-18. Branch `gate-020k-web-rollback-guard`, from `master` at `49b1383`. Draft PR into `master`. **Nothing was run against Azure.**

The founder started this gate on 2026-12-18 ("Yes, fix both gaps"), for the first of two gaps found while preparing the S9 cutover.

## Goal

`docs/azure/s9-cutover-runbook.md` section 6 step 2 rolls the web app back to the default domain by redeploying the previous parameters. No guard mode accepted that what-if:

- `--component web` accepts only a `Create`;
- `--component web-cutover` requires the custom domain origin and a binding, and refuses a `Delete` of `customDomains`.

So the rollback could only be checked by eye. This gate adds `--component web-rollback`, which accepts exactly that rollback and nothing else.

## Changed files

- `scripts/azure-data/check-cleanstart-whatif.mjs`: `--component web-rollback` and the exported `checkWebRollback`.
- `scripts/azure-data/test-cleanstart-whatif.mjs`: 41 new tests (K01-K48).
- `docs/azure/s9-cutover-runbook.md`: section 6 step 2 cites the new mode.
- `docs/gates/gate-020k-web-rollback-guard.md` (this file).

The profile `infra/azure/cleanstart/cutover-profile.json` is unchanged: the rollback target is its existing `web` section.

## Design

`--component web-rollback --enabled true --image-digest <hex> [--compiled-template <web.arm.json>]` accepts a what-if only when all of these hold:

1. The what-if succeeded, with no unevaluated changes, non-Info diagnostics or secret-looking material. Every change is inside the resource group, and no resource ID appears twice.
2. Exactly one change is not `NoChange`/`Ignore`: a **`Modify`** of the web app. No `Create` and no `Delete` of anything, including role assignments and the managed certificate.
3. The web identity is present and unchanged.
4. The predicted app passes **every existing web-app invariant** with the profile's `web` section as it stands: the default `publicOrigin`, `minReplicas` 0, identity, registry, Key Vault secrets, environment, HTTPS-only ingress, environment-variable allowlist and values, and the approved image digest.
5. The predicted app has **no custom domain binding** (`customDomains` absent or empty).
6. **A property allowlist over the what-if `delta`.** Every changed leaf property must be one of:
   - `properties.template.scale.minReplicas`;
   - `properties.template.containers.0.image`;
   - the `value` of the `CBC_AZURE_PUBLIC_ORIGIN` entry;
   - `properties.configuration.ingress.customDomains` (Delete or Modify, never Create).

   `NoEffect` entries are ignored. Anything else is refused, and so is a `Modify` with no delta.
7. `--principal-id`, schema evidence and live-target evidence are refused.

`--component web` and `--component web-cutover` both still refuse the rollback what-if (tests K46 and K47).

The template never deletes the managed certificate, so it stays in the environment after a rollback. A certificate whose hostname is no longer bound cannot renew; that is a later clean-up decision, not part of the rollback.

## Validation (offline, this branch)

- `node scripts/azure-data/test-cleanstart-whatif.mjs`: `=== Gate 008D clean-start what-if guard: 355 passed, 0 failed ===`. `master` had 314; the 41 new tests are:
  - 3 positive: rollback with an empty binding list, with the list removed, and with an image change;
  - 29 negative what-ifs (wrong change type, extra resources, origin, replicas, image, binding kept or added, delta outside the allowlist, envelope problems);
  - 9 option and mode refusals.
- `node scripts/azure-data/test-schema-evidence.mjs`: 40 passed, 0 failed.
- `node scripts/azure-data/test-cleanstart-deployment-contract.mjs`: passed.
- `node scripts/azure-data/test-worker-job-iac.mjs`: 44 checks passed.

## Not verified

- **The real what-if shape of the rollback.** The fixtures follow the Azure CLI `delta` format. Real output may list other properties as changed; the guard then refuses, which is fail-closed. The fix is a reviewed change to the allowlist, never `--force`.
- No what-if was run, and nothing was deployed.

## Out of scope

- Any Azure, DNS, Entra or certificate action, and any deployment.
- Keeping the certificate binding on a later cutover redeploy (Gate 020L).
