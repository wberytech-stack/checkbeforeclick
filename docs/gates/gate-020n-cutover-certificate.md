# Gate 020N: S9 cutover log, and the managed certificate recorded in the profile (runbook step 4.6)

Date: 2026-12-18. Branch `gate-020n-cutover-certificate`, from `master` at `79a88f1`. Draft PR into `master`.

This is step 4.6 of the S9 runbook, which says "Agent drafts, founder merges". It is part of the cutover the founder approved on 2026-12-18. The agent ran no deployment, DNS, Entra or certificate step: the founder ran each one.

## Change

`infra/azure/cleanstart/cutover-profile.json`: `cutover.customDomainCertificateName` changes from `""` to `mc-cae-cbc-azweb--checkbeforeclick-3119`. That is the managed certificate Azure created during step 4.5.

**Until this merges, no web deployment from the template.** A deployment with an empty name would set the binding back to `Disabled` and stop HTTPS on `checkbeforeclick.com`, and the guard refuses one (Gate 020L).

## Validation (read-only what-if, record item 1)

- **The what-if.** It ran on `azure-only-web.bicep` at `79a88f1`, with the step 4.3 parameters plus `customDomainCertificateName=mc-cae-cbc-azweb--checkbeforeclick-3119`.
- **The app's delta.** It shows only the known what-if noise (Gate 020M): unresolved references and server defaults. There is no change to `customDomains`, so the live `SniEnabled` binding is kept.
- **With this profile,** the guard (`--component web-cutover --compiled-template … --principal-id bc547798-…`) **accepts** the what-if.
- **With the old profile (name `""`),** the guard **refuses** the same what-if: "the live app serves checkbeforeclick.com with certificate mc-cae-cbc-azweb--checkbeforeclick-3119; set cutover.customDomainCertificateName …". This is the 020L protection working on live data.
- **Guard tests:** `node scripts/azure-data/test-cleanstart-whatif.mjs`: `393 passed, 0 failed`. C01 reads the committed profile and still passes.

## Cutover log (2026-12-18, times UTC)

| Step | Who | Action | Result |
| --- | --- | --- | --- |
| Preparation | Agent, read-only | `az containerapp env show`: static IP and verification ID. Public DNS: the apex was a CNAME to Vercel (`…vercel-dns-0…`), DNS only, on Cloudflare | `20.175.198.217`; verification ID `D29B5550…826585` |
| 4.3, first try | Founder | `az deployment group create -n cbc-azweb-cutover-20261218 …` before the TXT record existed | Failed, `InvalidCustomHostNameValidation`. Agent post-check: the app was unchanged (revision `--0000002`, `minReplicas` 0, no domain, healthz 200), and the 4 role assignments were re-put with identical values |
| 4.1 | Founder | Cloudflare TXT `asuid.checkbeforeclick.com` | Agent confirmed it resolves on Cloudflare's own name server, 1.1.1.1 and 8.8.8.8 |
| 4.2 | Founder | Entra redirect URI `https://checkbeforeclick.com/auth/callback` | Not verified by the agent (no Entra access) |
| 4.3 | Founder | The same deployment, again, at 14:37:19 | `Succeeded`. Agent post-check below |
| 4.4 | Founder | Cloudflare: apex CNAME to Vercel replaced by A `20.175.198.217`, DNS only | Agent confirmed `20.175.198.217` on Cloudflare's own name server, 1.1.1.1 and 8.8.8.8 |
| 4.5 | Founder | `az containerapp hostname bind … --hostname checkbeforeclick.com --environment cae-cbc-azweb-cc-001 --validation-method HTTP` | Managed certificate `mc-cae-cbc-azweb--checkbeforeclick-3119` created and bound |

### Post-checks (agent, read-only, record item 5)

- **After 4.3:**
  - revision `--0000003` is Healthy, `RunningAtMaxScale`, with 100% of traffic; `--0000002` was deprovisioned;
  - the image is still `f29b2536…`, `minReplicas` is 1 and `maxReplicas` 1;
  - the origin is `https://checkbeforeclick.com`;
  - `AZURE_CLIENT_ID` is unchanged at `449f98e5-…`;
  - traffic is still `latestRevision` at 100%, and `workloadProfileName` is still `Consumption`;
  - `maxInactiveRevisions` now reads as unset (it was 100), which has no effect on the running revision.
- **After 4.5:**
  - the binding is `SniEnabled` on `managedCertificates/mc-cae-cbc-azweb--checkbeforeclick-3119`, and the certificate is `Succeeded`;
  - the TLS certificate is `CN=checkbeforeclick.com`, issued by DigiCert `GeoTrust TLS RSA CA G1`, valid 2026-12-18 to 2027-06-18;
  - over `https://checkbeforeclick.com`: `/api/healthz` 200, `/azure` 200, `/_next/image` 404, `/api/scan` 404;
  - `http://` redirects (301) to `https://`;
  - `/auth/azure/start` returns 303 to the External ID authorize endpoint with `redirect_uri=https://checkbeforeclick.com/auth/callback`; the state, nonce and PKCE values were not recorded.

## Not exercised

Runbook section 5, checks 2 and 3, are the founder's browser checks:

- sign up with a new account on `https://checkbeforeclick.com` and confirm the `__Host-cbc-session` cookie;
- run one scan to a final result.

## Changed files

- `infra/azure/cleanstart/cutover-profile.json`
- `docs/gates/gate-020n-cutover-certificate.md` (this file)
- `.agents/claude-handoff.yaml`

## Next (separate founder decisions)

- Remove the default-domain redirect URI in Entra, once the browser checks pass (runbook section 5).
- Vercel retirement. The founder said on 2026-12-18 that nothing on Vercel needs to be kept. It is recorded in a docs-only gate, which then amends AGENTS.md section 20. Any action on Vercel is the founder's.
- `.agents/state.yaml` reconciliation for the cutover, and `az logout` when the session's Azure work ends.
