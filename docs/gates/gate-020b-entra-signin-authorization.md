# Gate 020B: authorization record for the Entra sign-in app (docs only)

**Goal.** Add a second authorization record under AGENTS.md section 20A, `docs/authorizations/2026-12-16-entra-signin-app.md`, so the agent session on the founder's PC may create and configure the staging Entra External ID sign-in app (step 3 of the staging plan), while the private key and every Key Vault secret value stay with the founder.

**Requested by.** The founder, 2026-12-16 ("Draft a wider note").

**Changed files.** `docs/authorizations/2026-12-16-entra-signin-app.md` (new), this document, and the action log of `docs/gates/gate-020a-azure-operating-authorization.md` (step 4 image builds). No code, workflow, dependency or infrastructure change, and no change to AGENTS.md or to the first record.

**Why the secrets stay with the founder.** Section 20A item 4 keeps reading, creating or rotating Key Vault secret values founder-only whatever a record says, so no record can delegate them.

**Effect of merging.** Docs only. On 2026-12-16 Vercel built merge commit `97b7104` as a Preview deployment, not Production.

**Action log.** (filled per section 20A item 5; empty at adoption)
