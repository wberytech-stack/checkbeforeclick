# R3 record: Vercel production isolation

Docs-only. Records the Vercel publication isolation performed by the founder on 2026-11-29 and the check that this change is meant to exercise.

- Production baseline: `checkbeforeclick.com` served the Ready Production deployment from `master` at `c8c4d6ba95c15003b054cc6980cdb8e0694fa38c` (merge of PR #53), created 2026-10-29 17:53:29 UTC.
- Branch `vercel-production` was created at that SHA (new branch, no force).
- Vercel's Production environment now tracks `vercel-production`. No new Production deployment appeared after the change.
- Expected result of merging this file to `master`: Vercel creates a **Preview** deployment only; the Production deployment stays on `c8c4d6b`.
- Promotion after R3: the founder fast-forwards `vercel-production` to the intended commit (`git push origin <sha>:refs/heads/vercel-production`).
- Rollback: set Production Branch back to `master`.

No application, infrastructure, dependency or workflow change.
