# S9 cutover runbook: point checkbeforeclick.com at the Azure web app (DRAFT, nothing executed)

Written in Gate 020C, 2026-12-17. **This runbook authorizes nothing.** Every step marked **founder** is a founder-only action under AGENTS.md sections 6.3, 8 and 20, and needs the founder's own approval naming it. An agent may run only what an effective authorization record enumerates (section 20A).

**Branch note.** Until PR #59 merges, these paths exist only on `gate-008b-azure-oidc-foundation`:

- `docs/azure/gate-008d-cutover-readiness.md`
- `docs/azure/gate-008e-private-network.md`
- `infra/azure/cleanstart/cutover-profile.json`
- `infra/azure/hosting/azure-only-web.bicep`
- `scripts/azure-data/`

Stage S9 of the plan in `docs/azure/gate-008d-cutover-readiness.md` section 6: "Cutover (DNS / custom domain) | S5–S8 all green and the founder approves; the rollback plan is ready | separate runbook". This is that runbook.

## 0. Current state (2026-12-17)

| Item | State | Source |
| --- | --- | --- |
| Old site | `checkbeforeclick.com` is served by Vercel. Vercel Production follows branch `vercel-production`; the latest Production deployment is `c8c4d6b` (2026-10-29) | Founder-confirmed 2026-12-17; GitHub deployments API; PR #66 record (unmerged) |
| New web app | `ca-cbc-azweb-cc-001` in `rg-cbc-prod-canadacentral-001`, at `https://ca-cbc-azweb-cc-001.jollyforest-b640f652.canadacentral.azurecontainerapps.io`, `minReplicas` 0 / max 1 | Gate 020A log |
| Worker | `caj-cbc-urlworker-cc-001`, every 5 minutes, paid Web Risk capped at 96 a day and 2,000 a month | Gate 020A log |
| Database | `cbc_cleanstart` on `pg-cbc-prod-cc-001`, migrations 001-011 | Gate 020A log |
| Sign-in | External ID app `cbc-azweb-staging`, redirect URI on the default domain only | Gate 020B log |
| Images | Built from `gate-008b-azure-oidc-foundation` at `d43dc43`; **not on `master`** | Gate 020A log |

## 1. Entry criteria (all must hold; stop otherwise)

1. **S8 cost check.** At least 7 days of the worker running (earliest about 2026-12-24); the run rate is within the record's cap; scale to zero is observed.
2. **S5 and S6 gaps closed.** Founder-run browser or API checks:
   - account B gets 404 when opening account A's scan by its address;
   - "Still waiting in the queue" appears after 90 seconds on an open, pending scan page;
   - the 11-submission rate test returns 429 with `Retry-After`.
3. **Code on `master`.** PRs #58 and #59 are merged under their own founder approvals, and the images to be served are rebuilt from `master` and checked by digest.
4. **Blocking gaps fixed** (section 2), each in its own reviewed gate.
5. **Logged findings decided.** The founder has decided each Gate 020A finding:
   - `cbc_prod` CONNECT for the runtime roles;
   - whether sign-out should end the Microsoft session;
   - worker throughput (batch size 1);
   - the stage 8 runbook corrections.
6. **Old accounts (settled).** Existing Supabase accounts are **not** migrated (Gate 008B, founder decision 2026-11-01). The founder confirmed on 2026-12-18 that they were demo accounts, so no customer notice is needed. `docs/azure/FOUNDATION.md` section 12 is marked superseded (Gate 020L).
7. **Authorization.** An authorization record covering the Azure steps below is in effect (merged by the founder, not expired).
8. **Rollback ready.** Section 6 has been read and its "before" values captured (step 3.2).

## 2. Blocking gaps (code changes, each its own gate)

| # | Gap | Why it blocks |
| --- | --- | --- |
| G1 | `scripts/azure-data/check-cleanstart-whatif.mjs` accepts only `Create` for the web component. It refuses `Modify`, requires `minReplicas` 0, and requires `publicOrigin` to equal `infra/azure/cleanstart/cutover-profile.json`, which pins the default domain | Step 4.3 is a `Modify` of the existing app with a new origin, and possibly `minReplicas` 1. A cutover mode of the guard is needed that accepts exactly those changes and nothing else |
| G2 | `infra/azure/hosting/azure-only-web.bicep` has no `customDomains` in its `ingress` block | A deployment of the template is expected to remove a custom domain bound outside it. The binding and its managed certificate must be in the template, so the step 4.3 deployment keeps them. Confirm with the what-if |
| G3 | Running images come from an unmerged branch | Entry criterion 3 |

## 3. Preparation (a day ahead)

1. **Founder:** lower the TTL of the `checkbeforeclick.com` records that will change (and `www`, if it is served) to 300 seconds at the DNS provider. Wait at least the old TTL.
2. **Founder:** capture the "before" state, keeping it outside the repository:
   - every DNS record for `checkbeforeclick.com` and `www.checkbeforeclick.com` (type, name, value, TTL);
   - the Vercel Production deployment (expect `c8c4d6b` on `vercel-production`);
   - the web app's current revision name and parameters (`az containerapp show`, read-only).
3. **Agent or founder, read-only:** confirm the web app is healthy (`/api/healthz` 200), and read the environment's static IP and custom-domain verification ID:

   ```
   az containerapp env show -g rg-cbc-prod-canadacentral-001 -n cae-cbc-azweb-cc-001 --query "{staticIp:properties.staticIp, verificationId:properties.customDomainConfiguration.customDomainVerificationId}"
   ```

4. **Founder:** choose the certificate approach:
   - an Azure managed certificate, which is free;
   - a certificate the founder supplies through Key Vault.

   For an apex domain, managed certificates are understood to need HTTP validation, so the domain must already point at the app before the certificate can be issued. That means a short HTTPS gap on the apex during issuance. **Verify against current Azure documentation at the time**; a supplied certificate avoids the gap.

## 4. Cutover steps (stop on any failure; go to section 6)

| Step | Who | Action | Accept when |
| --- | --- | --- | --- |
| 4.1 | **Founder** | DNS: add `TXT asuid.checkbeforeclick.com` = the verification ID (and `asuid.www` if `www` is served) | The TXT records resolve publicly |
| 4.2 | **Founder** (Entra, outside any record) | External ID tenant `af19f0c2-1c22-44d5-8b17-4b5f6af16b05`, app `cbc-azweb-staging` (client `a92a9678-07a2-427e-8c42-21c1b82445cc`), Authentication: **add** the Web redirect URI `https://checkbeforeclick.com/auth/callback`. Keep the default-domain URI until step 5 passes | Both URIs are listed |
| 4.3 | **Founder** deploys (section 20); agent runs the what-if and guard if the record permits | With G1 and G2 fixed: what-if of `azure-only-web.bicep` with the custom domain (and managed certificate), `publicOrigin=https://checkbeforeclick.com`, and the `minReplicas` the founder chose (decision P8: 1 at cutover). The cutover guard accepts: `node scripts/azure-data/check-cleanstart-whatif.mjs --profile infra/azure/cleanstart/cutover-profile.json --component web-cutover --enabled true --whatif <what-if.json> --image-digest <hex> --compiled-template <web.arm.json> --principal-id <web identity principal ID from read-only az identity show>` (Gate 020M: real output shows the four web role assignments as a principalId Modify); the founder reads the diff; the founder runs `az deployment group create` | The deployment succeeds; the what-if showed only the expected `Modify` and `Create` |
| 4.4 | **Founder** | DNS: point `checkbeforeclick.com` at the environment's static IP (A record), and `www` (CNAME) at the app's FQDN, if served | Public resolvers return the new values |
| 4.5 | Agent or founder, read-only | Certificate status: `az containerapp hostname list -g rg-cbc-prod-canadacentral-001 -n ca-cbc-azweb-cc-001` | The binding shows `SniEnabled` with a certificate |
| 4.6 | Agent drafts, **founder** merges | A draft PR sets `cutover.customDomainCertificateName` in `infra/azure/cleanstart/cutover-profile.json` to the certificate name from step 4.5 (the last part of its `certificateId`). **No web deployment from the template until it is merged.** A deployment with an empty name would set the binding back to `Disabled` and stop HTTPS on the domain; the cutover guard refuses it (Gate 020L) | The PR is merged; a later what-if keeps the `SniEnabled` binding |

**Between 4.3 and 4.4, sign-in only works on the new domain.** The app builds `redirect_uri` only from `CBC_AZURE_PUBLIC_ORIGIN` (Gate 008C), so a sign-in started on the default domain returns to `checkbeforeclick.com`, which still resolves to Vercel until 4.4. Keep this window short, or run 4.3 and 4.4 back to back.

## 5. Checks after cutover

1. `https://checkbeforeclick.com` presents a valid certificate for the name, and `/api/healthz` returns 200.
2. Founder: sign up with a **new** account on `https://checkbeforeclick.com`; the `__Host-cbc-session` cookie is on `checkbeforeclick.com`.
3. Founder: one scan reaches a final result within a few worker runs; it is never shown as "safe" while pending.
4. Vercel Production is unchanged (still `c8c4d6b`), so rollback stays possible. (Gate 020Q, 2026-12-19: no longer applies. Vercel is retired; see section 6.)
5. Then, as separate founder decisions:
   - remove the default-domain redirect URI in Entra;
   - raise DNS TTLs back to normal.

## 6. Rollback

**Gate 020Q, 2026-12-19: the rollback to Vercel no longer exists.** The founder deleted the Vercel account and team, so there is no Vercel deployment to return to. Do **not** restore the "before" DNS records from step 3.2: they would point `checkbeforeclick.com` at Vercel, which no longer serves this project, so the site would go down, and whoever controls a Vercel project that claims the domain could serve it.

**Rollback now means returning the web app to its previous Azure revision.** The app runs in single revision mode (`activeRevisionsMode: 'Single'` in `infra/azure/hosting/azure-only-web.bicep`), so only one revision serves traffic at a time. Each step is a founder action under AGENTS.md section 20 (approval naming the environment and the image):

1. Identify the previous approved image digest from the gate log of the last deployment (for example the Gate 020A or 020G records). The custom domain, certificate and `publicOrigin` `https://checkbeforeclick.com` stay as they are.
2. Redeploy the web app with that digest, with the same what-if guard and approval as a normal web deployment. Reactivating the previous revision, if Azure still holds it, is equivalent and needs the same approval.
3. Check `https://checkbeforeclick.com/api/healthz` returns 200 and sign-in still works.

A bad worker release is rolled back the same way, with the previous worker image digest.

The original cutover rollback below is kept only as a record. Its step 1 must not be used, and step 2 would move sign-in back to the default domain while nothing else serves `checkbeforeclick.com`.

1. **DNS (retired, do not use):** restore the captured "before" records from step 3.2. With TTL 300, most clients return to Vercel within minutes.
2. **Web app (record only):** redeploy the previous parameters (default-domain `publicOrigin`, `minReplicas` 0) with the same approval rules as step 4.3. Until then, sign-in on the default domain fails, because the redirect goes to `checkbeforeclick.com`. Before the deployment, run the what-if through `node scripts/azure-data/check-cleanstart-whatif.mjs --component web-rollback --profile infra/azure/cleanstart/cutover-profile.json --enabled true --whatif <what-if.json> --image-digest <hex> --compiled-template <web.arm.json> --principal-id <web identity principal ID>` (Gates 020K and 020M). It accepts only a `Modify` of the web app back to the profile's `web` section: the default origin, `minReplicas` 0, no custom domain binding, and the approved image. The managed certificate stays in the environment; the template never deletes it.
3. **Entra (record only):** removing the added redirect URI is optional; it is harmless while DNS points at Vercel.

Data created on Azure during the attempt stays in `cbc_cleanstart`; rollback does not delete it.

## 7. After a successful cutover (separate gates)

- Record Vercel's retirement in a docs-only gate, then amend AGENTS.md section 20 (its transition rule). Done in Gate 020Q (`docs/gates/gate-020q-legacy-retirement.md`).
- Retire Supabase.
- Database firewall R3 (`docs/azure/gate-008e-private-network.md`): no standing firewall rules.
- Reconcile `.agents/state.yaml`.

## 8. Logging

Every agent action under a record is logged in the gate document of the gate that runs this runbook: command, target and result, with no secret values (section 20A item 5). Founder-run steps are marked as founder-run.
