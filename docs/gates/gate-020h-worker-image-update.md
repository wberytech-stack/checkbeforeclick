# Gate 020H: worker image update mode for the what-if guard (gap G4)

- **Status:** draft PR into `gate-008b-azure-oidc-foundation`.
- **Base:** `gate-008b-azure-oidc-foundation` at `a4bd38c`. The guard exists only there; this is the same section 6.5 base deviation as 020E/020F.
- **Approval:** On 2026-12-18 the founder, in their own words: "Start G4 for the worker's guard, as a draft PR."
- **Origin:** `docs/gates/gate-020f-whatif-cutover-guard.md` (worker-guard gap) and `docs/gates/gate-020g-master-image-plan.md` (phase A, G4).

## Problem

The `worker` component of `scripts/azure-data/check-cleanstart-whatif.mjs` accepts only `Create`: it is the activation check. Once the job `caj-cbc-urlworker-cc-001` exists, a what-if for a new worker image shows a `Modify`. That is refused, so the guard cannot clear a worker image redeploy.

## Change

New component `--component worker-image-update`, which works like `web-cutover`.

| Check | Rule |
|---|---|
| Profile | Complete (`requireComplete: true`). No new profile fields. |
| Inputs | `--enabled true` and `--image-digest <new worker sha256>` are required. `--principal-id`, `--schema-evidence` and `--live-target-evidence` are refused: these belong to activation. |
| Compiled template | Optional `--compiled-template`, checked with `checkCompiledWorkerJob`. It is required in practice for real what-if output, which masks the secret name. |
| Envelope | Status `Succeeded`, no error, no `potentialChanges`, only `Info` diagnostics, a `changes` array, and no secret-looking text. This envelope check is now shared with `web-cutover`; its behaviour is unchanged. |
| Resources | Exactly one `Modify`, of the worker job. The worker identity must be present and `NoChange`/`Ignore`. Every other entry, role assignments included, must be `NoChange`/`Ignore`. Nothing may lie outside the resource group, and no resource ID may appear twice. |
| Predicted job | Passes every `checkWorkerJob` invariant with the new digest: identity, new environment, schedule, no retries, registry identity, the one Key Vault secret, env allowlist, caps, DB role without a password, and client IDs. |
| Evidence tag | `tags.schemaEvidenceSha256` must still be present (64 hex), carried over from the activation. |
| Delta | The only accepted change is `properties.template.containers.0.image`, as a `Modify`; `NoEffect` entries are ignored. An image change must be present. |

Anything that needs new schema, new caps, a new schedule or new secrets is not an image update. It needs the full `worker` stage and its own approval.

## Operator sequence (for the founder, not run by an agent)

1. Build and push the worker image (G3 plan, phase C), then record its digest.
2. Run the what-if against the worker template with the job's **current** parameters, changing only `workerImageSha256`. Pass the same `deployWorker`, `allowPaidProvider`, `schemaPrerequisitesVerified`, `schemaEvidenceSha256` (the value from the activation), `provisionWorkerIdentity`, `scheduleCron` and caps, so that only the image differs.
3. `az bicep build` the worker template at the same commit.
4. Run the guard:
   ```
   node scripts/azure-data/check-cleanstart-whatif.mjs --profile infra/azure/cleanstart/cutover-profile.json --component worker-image-update --enabled true --whatif <whatif.json> --image-digest <new digest> --compiled-template <worker.arm.json>
   ```
5. Founder-approved `az deployment group create` with the same parameters (section 20).

The S9 runbook (`docs/azure/s9-cutover-runbook.md`, on `master`) does not cite this mode yet. It should be updated when the 020G plan reaches master.

## Validation (offline)

- **`node scripts/azure-data/test-cleanstart-whatif.mjs`:** 314 passed, 0 failed (273 before, 41 new: U01–U48).
  - **Accepted:** U01 (synthetic shape) and U02 (real shape plus compiled template).
  - **Refused:** U03 (real shape without the template) and 36 negatives covering every row of the table above.
  - **Reasons checked:** each refusal was confirmed to fail for its intended reason, using a temporary copy of the test that printed the problems. The copy was then deleted.
  - **Existing modes:** the plain `worker` mode and `web-cutover` both refuse the update (U47, U48). All C tests for `web-cutover` still pass with the shared envelope check.
- **Unchanged and passing:**
  - `test-schema-evidence.mjs` (40/0)
  - `test-cleanstart-deployment-contract.mjs`
  - `validate-compiled-iac.mjs --self-test`
- **Not exercised:** a real Azure what-if of a worker image update. Its delta shape is assumed to match the web app's Modify, as in 020F, and should be checked against the first real capture.

## Out of scope

- Template changes.
- Building, pushing or deploying images.
- Any Azure action.
