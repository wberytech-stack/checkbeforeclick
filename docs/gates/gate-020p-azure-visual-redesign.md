# Gate 020P: Azure surface visual redesign ("Midnight & Sand")

Date: 2026-12-19. Branch `gate-020p-azure-visual-redesign`, from `master` at `bb2c7b2`. Draft PR into `master`.

The founder started this gate on 2026-12-19. He wanted the "Dubai standard" look from his 2026-12-16 brief (sections 24 and 25) without weakening the security value. He reviewed mockups of two directions and chose direction B ("Build B"): the brief's midnight navy, electric blue and cyan, plus a restrained sand-gold brand detail.

Nothing was deployed. There is no migration, no dependency change, no server or API change and no Azure action.

## Scope

Only the Azure customer surface: `/azure/welcome` (landing) and `/azure` (Security Center). The legacy Vercel pages are untouched.

## Design

- **Tokens.** `app/globals.css` gains `--az-*` colour tokens (light and dark), exposed to Tailwind as `az-*` colours. Sand-gold (`--az-br`) is used only for the brand mark, section labels and the hero light, never on a verdict or an action. Contrast was chosen for WCAG 2.2 AA in both themes.
- **Landing.**
  - The hero has a link box: the visitor can paste a link at once.
  - A labelled sample investigation ("Illustrative data", invented names) shows how a result looks.
  - A "what a check tells you / what it can't promise" band and a three-step "how it works" follow.
  - The headline, the "Open Security Center" and "/auth/azure/start" links, and "not proof that a link is safe" are kept (the container test checks them).
- **Landing link hand-off (`src/client/azurePendingCheck.ts`).**
  - The landing form validates the link with the existing `validateSubmittedUrl` and navigates to `/azure#check=<encoded>`. A fragment is never sent in a request.
  - The Security Center reads it once, stores it in this tab's `sessionStorage` so it survives the sign-in round trip, removes the fragment from the address bar, and only pre-fills the form. Nothing is submitted for the person. The stored value is re-validated and cleared after a successful submit.
- **Security Center.**
  - The brand lockup replaces "Security Center · Azure edition" (the hosting name no longer shows).
  - The left navigation can be collapsed to icons on desktop.
  - The URL form is a wide command bar.
  - Four metrics are computed once from recent history: recent scans, needs attention, in progress, not confirmed. The three per-scan metrics that repeated the investigation status are gone.
  - **Waiting state:** an indeterminate bar, real steps (submitted, queued for `pending`, checking for `processing`, result) and elapsed time. The existing `scanPresentation` wording is unchanged, including the 90-second "not assessed" message.
  - **Result:** a large verdict with its icon, then the explanation, recommended action and evidence list. A **link breakdown** (`src/client/azureLinkBreakdown.ts`) is read only from the submitted link's text: the full host name, scheme, path and up to 8 query *names* (never values). It does not infer an owner or "main" domain (review finding on PR #93: a last-labels guess is wrong for shared hosting such as `tenant.github.io` and `tenant.azurewebsites.net`; a public suffix list would be a dependency decision for its own gate). The screen says the link was not opened, that a familiar name inside a host name does not show who runs the site, and that `https` is not trust. Nothing is fetched.
  - **History:** filter chips (same `AzureHistoryFilter` values), a new date filter (any, 24 hours, 7 days, 30 days, client-side on `created_at`), verdict chips with icon and words, and the full host name emphasised over the path.
- **Verdict truthfulness.** `src/client/azureVerdictUi.ts` maps status and verdict to one of five visual kinds. A `safe` verdict maps to "unconfirmed" and is never shown as safe. Labels still come from `scanPresentation` and `historyRiskLabel`.
- **Shared pieces.** `app/azure/BrandMark.tsx` (new shield and pointer mark) and `app/azure/VerdictUi.tsx` (inline SVG verdict icons, no new icon names from `lucide-react`). `AppearanceToggle`, `AccountMenu` and `AzureFooter` use the tokens.
- **Spec.** `docs/design/azure-product-design-spec.md` sections 2 and 3 describe the new layout and palette.

## Gate 021B integration (PR #91)

A review on PR #93 asked that the redesign keep the fix in draft PR #91 (Gate 021B). Its single commit `07a7333` is merged into this branch, and its behaviour is carried into the redesigned page:

- the investigation keeps `{ id, rawInput }` together, so draft edits and refreshed history never relabel it;
- "Check again" keeps the "Last retrieved result — it may be out of date" disclosure until a successful parsed read;
- a failed read with no retained result says "Current scan status unavailable" instead of showing a loading state.

The submitted URL is now one element marked `data-investigation-target`. `scripts/azure-auth/test-investigation-context.mjs` locates it by that attribute instead of a CSS class string, so the regression test no longer depends on styling. Effect order is unchanged (the new landing hand-off effect runs last).

## Validation

| Command | Result |
| --- | --- |
| `node --import ./scripts/azure-auth/resolve-ts.mjs scripts/azure-auth/test-link-breakdown.ts` (new, added to `azure-oidc-validate`) | `31 link breakdown and verdict assertions passed`, including `tenant.github.io` and `tenant.azurewebsites.net` with no inferred owner |
| `test-scan-ui.ts` | all PASS |
| `test-history-ui.ts` | `40 offline assertions passed` |
| `test-theme.ts` | `18 offline assertions passed` |
| `test-session-ui.ts` | `40 offline assertions passed` |
| `test-azure-web-routing.ts` | `42 offline assertions passed` |
| `test-security-headers.mjs` | `4 passed` |
| Syntax transpile of every changed `.tsx`/`.ts` (Bun, no type information) | all parse |

## Not exercised locally

- `tsc --noEmit`, `next build`, the container and standalone tests, `test-hosting-safety.ts` and Gate 021B's `test-investigation-context.mjs` (needs `typescript`, `react`, `react-dom`): they need `npm ci`, which was not run in this session. CI (`azure-oidc-validate`) runs all of them on the draft PR, including the Docker build of `cbc-azure-web`.
- Visual screenshot validation (spec section 10) in a real browser: not run here. It needs a build; to be done on the CI image or a preview before merge.
- The signed-in states against live data.

## Deploying (founder-only, after the merge)

Merging does not deploy to Azure. After a founder-approved merge, the `cbc-azure-web` image is built from the merge commit and the founder deploys that image digest, as in Gate 020O.
