# Gate 020A: adopt section 20A and the first Azure operating authorization (docs only)

**Goal.** Adopt the amendment drafted on PR #59 (`docs/governance/proposed-amendment-agents-md.patch`, applied here unchanged) and the first authorization record, `docs/authorizations/2026-12-16-azure-staging.md`, so an agent session on the founder's PC may run the enumerated staging steps.

**Requested by.** The founder, 2026-12-16 ("Set up my PC anyway"), after choosing to let Claude run steps on the founder's PC.

**Changed files.** `AGENTS.md` (sections 6.3, 8, 20 and new 20A), `docs/authorizations/2026-12-16-azure-staging.md`, this document. No code, workflow, dependency or infrastructure change.

**Effect of merging.** Docs only. If Vercel still publishes `master`, it would republish the same application code with these three files added; no behaviour changes.

**Action log.** (filled per section 20A item 5; empty at adoption)

| Date | Action (record item) | Command and target | Result |
| --- | --- | --- | --- |
| 2026-12-16 | Image build (item 2) | `az acr build -r crcbcprodcc001 -f Dockerfile.azure-web -t cbc-azure-web:d43dc43ade3059ebdbe27cb9b3d0de6ac450c6b8 .`, from `gate-008b-azure-oidc-foundation` at `d43dc43` | ACR run `cx1` succeeded; digest `sha256:2e3abf4f…d486` (abbreviated as reported by the founder's PC session) |
| 2026-12-16 | Image build (item 2) | `az acr build -r crcbcprodcc001 -f Dockerfile.azure-worker -t cbc-azure-worker:d43dc43ade3059ebdbe27cb9b3d0de6ac450c6b8 .`, same commit | ACR run `cx2` succeeded; digest `sha256:95fa7fa6…5427` (abbreviated as reported) |
| 2026-12-16 | Post-check (item 4) | `az acr repository show` for both tags | Digests matched the build runs; the founder then ran `az logout` |

