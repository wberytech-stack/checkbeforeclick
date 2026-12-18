# Gate 020L: a later cutover deployment keeps the certificate binding

Date: 2026-12-18. Branch `gate-020l-keep-certificate-binding`, from `master` at `49b1383`. Draft PR into `master`. **Nothing was run against Azure.**

The founder started this gate on 2026-12-18 ("Yes, fix both gaps"), for the second of two gaps found while preparing the S9 cutover. The same day he said the old accounts were all demo accounts ("everything was demo so dont worry about them"), so this gate also settles runbook entry criterion 6.

## Goal

At cutover the template binds `checkbeforeclick.com` as `Disabled`, because `cutover.customDomainCertificateName` in `infra/azure/cleanstart/cutover-profile.json` is `''` (Gate 020E). The managed certificate is then issued outside the template, and the binding becomes `SniEnabled`.

Any later web deployment from the template with the name still `''` (an image update, for example) would set the binding back to `Disabled` and stop HTTPS on the domain. The cutover guard did not catch this: it only looked at the predicted `after`, which is a valid `Disabled` binding, and a what-if delta that only changes `bindingType` passed its allowlist. Test L03 shows this: it fails against the guard on `master`.

## Changed files

- `scripts/azure-data/check-cleanstart-whatif.mjs`: `checkWebCutover` now reads the what-if's `before` state.
- `scripts/azure-data/test-cleanstart-whatif.mjs`: 9 new tests (L01-L09); the 020F fixtures now carry a `before` state.
- `docs/azure/s9-cutover-runbook.md`: new step 4.6, step 4.3 names the guard mode, and entry criterion 6 is settled.
- `docs/azure/FOUNDATION.md`: section 12 (existing user relink) is marked superseded, with two lines that pointed to it.
- `.agents/claude-handoff.yaml`: checkpoint for Gates 020K and 020L.
- `docs/gates/gate-020l-keep-certificate-binding.md` (this file).

## Design

`--component web-cutover` keeps every Gate 020F rule and adds these, read from the `Modify`'s `before`:

1. `before` must be present; without it the guard refuses (fail closed).
2. Every live binding must be for the profile's hostname. A live binding for another name (for example `www`) would be removed by the deployment, so it is refused.
3. If the live binding has a certificate and the profile's certificate name is `''`, the guard refuses and names the live certificate to put in the profile.
4. If the profile names a certificate other than the live one, the guard refuses: the deployment would switch certificates.

Certificate IDs compare case-insensitively.

Runbook step 4.6: once step 4.5 shows the `SniEnabled` binding, a draft PR sets `cutover.customDomainCertificateName` to the certificate's name, and no web deployment from the template happens until the founder merges it.

## Validation (offline, this branch)

- `node scripts/azure-data/test-cleanstart-whatif.mjs`: `=== Gate 008D clean-start what-if guard: 323 passed, 0 failed ===`. `master` had 314.
- The same tests against the guard on `master`: 318 passed, 5 failed (L03-L07), which confirms the gap.
- `node scripts/azure-data/test-schema-evidence.mjs`: 40 passed, 0 failed.
- `node scripts/azure-data/test-cleanstart-deployment-contract.mjs`: passed.
- `node scripts/azure-data/test-worker-job-iac.mjs`: 44 checks passed.

## Not verified

- **The real what-if shape.** That Azure what-if output carries `before` for a `Modify` of a container app, and shows the live `certificateId` as a full resource ID. If it does not, the guard refuses, which is fail-closed; the fix is a reviewed change, never `--force`.
- No what-if was run, and nothing was deployed.

## Relation to Gate 020K

Gate 020K (PR #84) adds `--component web-rollback`, which removes the binding on purpose. Both gates edit the guard and its tests in separate places and merge cleanly in either order. Merged together locally, the guard tests give 364 passed, 0 failed.

## Out of scope

- Any Azure, DNS, Entra or certificate action, and any deployment.
- `www.checkbeforeclick.com`, which the profile does not cover.
- `.agents/state.yaml`: these gates change no recorded state until they merge.
