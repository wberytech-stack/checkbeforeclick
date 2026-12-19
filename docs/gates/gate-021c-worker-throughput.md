# Gate 021C: worker throughput (every minute, three scans per run)

- **Status:** draft PR into `master`.
- **Base:** `master` at `bb2c7b2`.
- **Approval:** On 2026-12-19 the founder, in their own words: "I start Gate 021C (worker throughput) with the scope in your brief: offline IaC, guard and test changes on a gate branch, draft PR. No deploy, no Azure change, no budget increase."
- **Nothing deployed.** No Azure call, no migration, no dependency change. The Web Risk caps stay 96/day and 2,000/month.

## Problem

The URL worker job `caj-cbc-urlworker-cc-001` runs every 5 minutes and handles one scan per run (batch 1, sequential).

- A user waits about 2.5 minutes on average, and up to about 5, for a verdict.
- A burst drains at one scan per 5 minutes. The 10 scans from the Gate 020P T3 rate test (`docs/gates/gate-020p-acceptance-results.md`) take about 50 minutes, and every other user's scans queue behind them.
- The worker code already supports batches up to 10 and concurrency up to 4 (`src/server/workers/azureWorkerConfig.ts`), but the template could not set them, and its schedule choices stopped at every 5 minutes.

`docs/azure/worker-execution-model-evaluation.md` rated this shape (option C plus E) as needing an IaC change. This gate is that change.

## Change

| Before | After (profile) |
| --- | --- |
| every 5 min, 1 scan per run | **every minute, up to 3 scans per run in parallel, 55 s limit per scan** |
| wait ~2.5 min average, ~5 min worst | ~30 s average, ~1 min worst (plus a few seconds of processing) |
| 10-scan burst: ~50 min | ~4 min |
| Web Risk caps 96/day, 2,000/month | unchanged |

### Template: `infra/azure/hosting/azure-url-worker-job.bicep`

- `scheduleCron` also allows `'*/1 * * * *'`. The default stays `'*/5 * * * *'`.
- New parameters, delivered as plain environment variables:

  | Parameter | Range | Default | Variable |
  | --- | --- | --- | --- |
  | `workerBatchSize` | 1–3 | 1 | `CBC_WORKER_BATCH_SIZE` |
  | `workerConcurrency` | 1–3 | 1 | `CBC_WORKER_CONCURRENCY` |
  | `workerMaxWorkMs` | 1,000–60,000 | 60,000 | `CBC_WORKER_MAX_WORK_MS` |

  The defaults equal the worker's own defaults, so a deployment that does not set them behaves exactly as before. The ranges are tighter than the code's (batch up to 10, concurrency up to 4).
- Parallelism (one replica), the 180 s replica timeout, no platform retries, the caps, the secret and the identities are unchanged.

### Profile: `infra/azure/cleanstart/cutover-profile.json`

`worker.scheduleCron` becomes `*/1 * * * *`, and `workerBatchSize` 3, `workerConcurrency` 3 and `workerMaxWorkMs` 55000 are added. One run is one round of up to three parallel scans, at most 55 s, which fits inside the worker's 120 s lease and the 180 s replica timeout.

### What-if guard: `scripts/azure-data/check-cleanstart-whatif.mjs`

- **Profile validation:** the new schedule choice; the three fields as integers within the template ranges; and the worker's own rule (`concurrency <= batch`, and `ceil(batch / concurrency) * maxWorkMs <= 120 s lease - 5 s`). A combination the worker would refuse makes every run abort without claiming, so the guard refuses it before any apply.
- **Job invariants (`checkWorkerJob`):** the three variables are allowed, must be plain values, and must equal the profile. This applies to every worker mode (activation, image update and settings update).
- **New mode `--component worker-settings-update`:** the only accepted what-if for changing the existing job's schedule and these settings.

  | Check | Rule |
  |---|---|
  | Inputs | As `worker-image-update`: `--enabled true`; `--image-digest` is the digest the job will run, even if unchanged; `--principal-id` and schema or live-target evidence are refused; `--compiled-template` is needed for real what-if output. |
  | Resources and envelope | Shared with `worker-image-update` (moved into one helper, `workerJobModify`; that mode's behaviour is unchanged): one Modify of the job, identity present and unchanged, everything else `NoChange`/`Ignore`, evidence tag kept, predicted job passing every invariant. |
  | Delta | Only the cron expression (Modify), the image (Modify), and the three settings variables (Create of the item, or Modify of its value), identified by name in the predicted job. Anything else, including the caps, other variables, parallelism, timeout, retries, secrets, resources and the evidence tag, is refused. At least the schedule or one setting must change; an image-only change must use `worker-image-update`. |

**Consequence:** once this is on `master`, the profile says every minute. `worker-image-update` will then refuse the live job until the settings are applied, because the predicted schedule must equal the profile. The next worker deployment should therefore be one `worker-settings-update` apply, which can also move the job to an image built from `master` (it still runs `d43dc43`).

## Why overlapping runs are safe

With a run every minute, a slow run can still be going when the next one starts.

- Claims use `FOR UPDATE OF j SKIP LOCKED` with a lease (migration 011, `app_claim_scan_jobs`), so two runs never take the same scan.
- Paid calls are bounded by the migration-011 platform budget (96/day, 2,000/month), not by the schedule or batch size.

## Cost

- **Web Risk:** no change. The caps bound paid calls whatever the schedule.
- **Compute (unverified estimate):** about 43,200 runs a month. At roughly 10–15 s each on 0.25 vCPU and 0.5 GiB, that is about 108,000–162,000 vCPU-seconds and 216,000–324,000 GiB-seconds. That may fit inside the Container Apps monthly free grant, which the web app also uses, but the grant size is **unverified**; confirm it on the Azure pricing page. If none of it were free, the list prices would put it at a few US dollars a month, inside the Gate 020C CA$110 cap.
- **Logs:** a few lines per run, well under the Log Analytics free ingestion.

## Operator sequence (for the founder, not run by an agent)

Each step that touches Azure needs its own founder approval under AGENTS.md sections 8 and 20.

1. After this PR merges: build and push the worker image from `master` and record its digest. (Alternatively keep the current digest; then `--image-digest` is the current one.)
2. Run the what-if against the worker template with the job's **current** activation parameters (`deployWorker`, `allowPaidProvider`, `schemaPrerequisitesVerified`, `schemaEvidenceSha256` from the activation, `provisionWorkerIdentity` and the caps), plus `scheduleCron='*/1 * * * *'`, `workerBatchSize=3`, `workerConcurrency=3`, `workerMaxWorkMs=55000` and `workerImageSha256`.
3. `az bicep build` the worker template at the same commit.
4. Run the guard:
   ```
   node scripts/azure-data/check-cleanstart-whatif.mjs --profile infra/azure/cleanstart/cutover-profile.json --component worker-settings-update --enabled true --whatif <whatif.json> --image-digest <digest the job will run> --compiled-template <worker.arm.json>
   ```
5. Founder-approved `az deployment group create` with the same parameters.
6. Check: submit three scans; all three should complete within about a minute. Then confirm the worker's count lines in the logs and that the provider budget counts still match.

**Rollback:** the same sequence with `scheduleCron='*/5 * * * *'` and the three settings at 1, 1, 60000, after reverting the profile to those values (otherwise the guard refuses).

## Validation (offline)

| Command | Result |
| --- | --- |
| `node scripts/azure-data/test-cleanstart-whatif.mjs` | **443 passed, 0 failed** (393 before; 50 new). The existing fixture gained the three variables. New: N46–N53 (profile negatives), S00–S05 (accepted shapes, including the real shape with the compiled template and an image in the same apply), S10–S35 (26 delta and job negatives), S40–S48 (inputs, other modes refusing the change, and a profile on the old schedule refusing the move). Refusal reasons for S19–S30 were checked with a temporary copy of the test that printed them; the copy was deleted. |
| `node scripts/azure-data/test-worker-job-iac.mjs` | **51 checks passed; 32 safety mutations detected** (44 and 25 before). Run on an LF copy of the template: in this Windows checkout `core.autocrlf=true` gives the template CRLF line endings, and two existing patterns expect `\n`, so the test fails on Windows for `master`'s unchanged template too. The repository stores LF, which is what CI checks. |
| `node scripts/azure-data/test-cleanstart-deployment-contract.mjs` | Passed: 13 web and 9 worker environment bindings. |
| `az bicep build` and `az bicep lint` of `azure-only-web.bicep`, `azure-url-worker-job.bicep` and `azure-private-network.bicep` | All succeed (Bicep 0.48.1, as in CI's step; no Azure login). |
| `validate-compiled-iac.mjs` on the compiled web and worker templates | Passed: 10 guarded resources. |
| `check-cleanstart-whatif.mjs --compiled-drift` | Passed: 4 web and 2 worker role assignments bound; secrets and variables as expected. |

- **Not exercised:** a real Azure what-if of a settings update. The delta shape for added environment variables (`env.<n>` Create) is assumed, as 020H assumed the image Modify, and should be checked against the first real capture. If Azure reports it differently, the guard refuses and the shape is added in a follow-up.

## Out of scope

- Any Azure action: image builds, what-if, deployment, scaling.
- Raising the Web Risk caps (a founder budget decision).
- Event-driven wake-up (new resources) or calling Web Risk from the web app (would undo the web/worker privilege split). Either is its own decision.
- The S9 runbook does not cite this mode yet.
