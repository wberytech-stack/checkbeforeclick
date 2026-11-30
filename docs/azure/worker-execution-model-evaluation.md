# Faster worker execution model: evaluation (no new resources, no higher provider consumption)

Evaluation only; nothing here changes code, IaC or any live setting. Facts are from the repository at `e29f7e1`.

## Baseline
Worker = Azure Container Apps Job, cron trigger, parallelism 1, 0.25 vCPU / 0.5 GiB, replicaTimeout 180 s, one run claims `batchSize` (default 1) jobs. The IaC allows only `*/5`, `*/15` and hourly. The clean-start profile says **`*/15`**.
Verdict-delivery latency is the wait for the next tick plus ~2-5 s of processing: p50 ≈ T/2, p95 ≈ 0.95 T for tick interval T.

| Cadence (batch 1) | Drain ceiling | Verdict p50 / p95 | Meets the live target (p95 <= 360 s)? |
| --- | --- | --- | --- |
| `*/15` (profile) | 96 scans/day | ~7.5 min / ~14 min | **No** |
| `*/5` | 288 scans/day | ~2.5 min / ~4.8 min | Yes |
| `*/1` | 1,440/day | ~30 s / ~57 s | Yes (needs an IaC change: not an allowed choice today) |

## Provider consumption
Paid Web Risk calls are bounded by the budget caps in migration 011, not by cadence: the physical maximum equals the lesser of the drain ceiling and the cap. Defaults are 300/day and 5,000/month. Therefore:
* `*/15` + defaults: ceiling 96/day (drain-limited).
* `*/5` + defaults: ceiling 288/day, i.e. **3x the profile's ceiling** if demand exists.
* To keep consumption **no higher than the profile**, run `*/5` **with `CBC_WORKER_PROVIDER_DAILY_CAP=96`** (and a monthly cap of about 2,000). Latency improves, the hard daily ceiling does not. Early acceptance demand is a handful of scans, so the cap is not reached.
* Gap: no IaC template sets these env vars, so today the caps can only be changed by editing the job (`az containerapp job update --set-env-vars`, a live change needing your approval and overwritten by the next template apply) or by a small IaC parameter addition (your approval; this is the only code/IaC change I would recommend before S7, and it is a founder decision, not a gate I am opening).

## Options considered
| Option | Provider spend | New resources | Verdict |
| --- | --- | --- | --- |
| A. Keep `*/15` | ceiling 96/day | none | Fails the latency target; acceptable only if you relax the target to ~15 min |
| **B. `*/5`, batch 1, daily cap 96** | **ceiling 96/day (unchanged)** | none | **Recommended.** p95 ~4.8 min; allowed IaC choice; compute ~8,640 runs/month x ~10 s x 0.25 vCPU ~ 21,600 vCPU-s (~0.5x the monthly free grant if the commonly cited 180,000 vCPU-s applies; **unverified, confirm on the Azure pricing page**) |
| C. `*/5`, batch 3, concurrency 3 | same cap | none | Helps bursts (three queued scans finish in one tick); needs the env change above; keep `maxWorkMs` <= 55 s so the single round fits the 120 s lease; no benefit for sparse traffic |
| D. Drain-until-empty loop inside one run (cadence unchanged) | same cap | none | Removes the "one job per tick" ceiling, but needs a code change and does nothing for the wait for the next tick: post-acceptance only |
| E. `*/1` cron | same cap | none | p95 ~1 min but needs an IaC edit and quadruples executions, token fetches and DB connections for little acceptance value |
| F. Event-driven wake-up (queue/Event Grid scaler) | same cap | **yes** (Service Bus or Event Grid) | **Excluded:** provisions resources; not approved |
| G. Run the provider call inside the web request | unbounded by the queue | none | **Excluded:** the web role would need result-write rights, collapsing the web/worker privilege split; the fast path was deliberately retired |

## Recommendation
Choose B for the acceptance candidate: set the worker job schedule to `*/5` (existing allowed value) and cap the daily budget at 96. Revisit C or D only if measured acceptance data (`measure-live-performance.mjs`) shows bursts, not before. **Declared in IaC (not applied):** the cutover profile now carries `scheduleCron` `*/5 * * * *`, `providerDailyCap` 96 and `providerMonthlyCap` 2000, and `azure-url-worker-job.bicep` delivers the caps as `CBC_WORKER_PROVIDER_DAILY_CAP` / `_MONTHLY_CAP` (Bicep ranges 0–300 / 0–5000). Bicep cannot check daily ≤ monthly; the worker config parser and `check-cleanstart-whatif.mjs` enforce it. Nothing is deployed or activated; applying it remains a founder-approved step. Decision needed from you: approve `*/5` with caps 96/2000.
