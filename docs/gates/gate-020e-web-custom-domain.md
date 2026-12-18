# Gate 020E: custom domain in the Azure web template (S9 runbook gap G2)

Date: 2026-12-17. Branch `gate-020e-web-custom-domain`, from `gate-008b-azure-oidc-foundation` at `f57b3aa`. Draft PR into `gate-008b-azure-oidc-foundation`. **Nothing was deployed or run against Azure.**

## Goal

Gap G2 of `docs/azure/s9-cutover-runbook.md` (on `master`): `infra/azure/hosting/azure-only-web.bicep` has no `customDomains` in its `ingress`. A deployment of the template is expected to remove a binding made outside it. The binding must be in the template, so the cutover deployment (runbook step 4.3) and every later one keep it.

## Changed files

- `infra/azure/hosting/azure-only-web.bicep`
- `scripts/azure-auth/test-azure-web-iac.mjs`
- `docs/gates/gate-020e-web-custom-domain.md` (this file)

## Design

Two new parameters, both defaulting to `''`:

| `customDomainName` | `customDomainCertificateName` | `ingress.customDomains` |
| --- | --- | --- |
| `''` | `''` | `[]`: no custom domain (as before) |
| set | `''` | one entry, `bindingType: 'Disabled'`: the hostname is added without a certificate |
| set | set | one entry, `bindingType: 'SniEnabled'`, `certificateId` = that **existing** certificate in the web app's environment (`managedEnvironments/<environmentName>/managedCertificates/<name>`) |
| `''` | set | the deployment fails (`fail(...)`) instead of silently ignoring the certificate |

The template never creates, changes or deletes a certificate, so the compiled web template still has exactly 6 resources, and `validate-compiled-iac.mjs` and `--compiled-drift` are unchanged. With both parameters left at `''`, the only compiled difference is an explicit empty `customDomains` list.

### Intended cutover sequence (each step is founder-only; see the runbook)

1. Deploy with `customDomainName=checkbeforeclick.com` and no certificate name: the hostname is added, `Disabled`. This needs the `asuid` TXT record first (runbook 4.1). It is the deployment the G1 guard mode (`web-cutover`, Gate 020F) checks.
2. DNS points the apex at the environment (runbook 4.4).
3. The founder issues the managed certificate and binds it, for example `az containerapp hostname bind -g rg-cbc-prod-canadacentral-001 -n ca-cbc-azweb-cc-001 --hostname checkbeforeclick.com --environment cae-cbc-azweb-cc-001 --validation-method HTTP`. Azure creates the managed certificate; read its name with `az containerapp env certificate list`.
4. **Every later deployment passes both parameters**, so the template restates the `SniEnabled` binding instead of removing it.

## Validation (offline, this branch)

- `az bicep build` and `az bicep lint` of the template (Bicep CLI 0.48.1): no errors or warnings.
- `node scripts/azure-auth/test-azure-web-iac.mjs`: `Azure-only web IaC: 46 contract checks passed; 17 safety mutations detected; 0 Azure calls`.
- `node scripts/azure-data/validate-compiled-iac.mjs --self-test`: `2 positive fixtures and 22 negative mutations passed`; on the freshly compiled web and worker templates: `Compiled Azure web and worker ARM contracts passed (10 guarded resources, no Azure calls)`.
- `check-cleanstart-whatif.mjs --compiled-drift`: `4 web and 2 worker role assignments bound; ... private network default-off, 6 resources, no firewall rule`.
- `node scripts/azure-data/test-cleanstart-deployment-contract.mjs`: `13 web and 6 worker env bindings, 12 detected regressions`.
- `node scripts/azure-data/test-cleanstart-whatif.mjs`: `236 passed, 0 failed`.

## Not verified (needs a founder-run what-if)

- Whether Azure what-if shows the default `customDomains: []` as a change against the running app (expected: no effect).
- The exact what-if shape of the `Disabled` binding, and whether a `Disabled` binding can be added before DNS points at the app (expected: yes, once the `asuid` TXT record exists).
- Whether an apex managed certificate accepts `TXT` validation as well as `HTTP`. **Check current Azure documentation before step 3.**

## Out of scope

- Any Azure, DNS, Entra or certificate action.
- The guard's cutover mode (G1, Gate 020F), and the image rebuild plan (G3, Gate 020G).
- `docs/azure/s9-cutover-runbook.md` is on `master` only; it is updated when this branch reaches `master`.
