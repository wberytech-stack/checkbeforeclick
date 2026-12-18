# Visual validation against `docs/design/azure-product-design-spec.md`

Method: Playwright screenshots of a real standalone production build (`CBC_AZURE_ONLY_MODE=1`, bundled Geist fonts), API responses mocked, at 375x812, 768x1024 and 1440x900, light and dark. A human-style visual review of each image was performed by the implementing agent on 2026-11-29; a founder or designer review is still required for sign-off. Screenshots here are a curated, colour-reduced subset (full matrix: 42 captures).

| Spec requirement | Result | Evidence / notes |
| --- | --- | --- |
| Premium enterprise identity, consistent across landing, auth, portal | Pass, with a note | Same navy/graphite palette, blue accent, Geist, shield mark across `*-landing` and `*-portal-*`. Note: landing content width (hero container narrower than the feature row) is slightly inconsistent, and the appearance bar is a separate strip above the landing header rather than part of it. Cosmetic; not changed. |
| Sentinel/Defender-inspired IA without copying | Pass | Left nav, metric strip, action + right panel, history table. No Microsoft marks, colours or copy. |
| Navy, graphite, restrained accent; typography, spacing, hierarchy | Pass | dark-desktop shots. Severity colours only on risk labels. |
| Left navigation | Pass at desktop (lg+) | At tablet and phone it becomes an in-page link row by design (spec section 2). |
| Compact metrics | Pass | three-card strip at every width. |
| Prominent URL submission | Pass | primary button, first interactive block. |
| Searchable, sortable history; severity filters | Pass | search box, status/risk filter, sort (header toggle on desktop, "Sort by" select on smaller screens). |
| Right-side investigation and evidence panel | Pass at desktop (xl+); stacked below on tablet/phone | `dark-desktop-4-investigation-dangerous`. |
| Truthful verdicts, evidence vs uncertainty | Pass | "Dangerous — do not open" with provider match listed as evidence; "Safety not confirmed" with "not proof the link is safe". The word "safe" is never used as a verdict. |
| Light/Dark/System, persistent | Pass | verified reload and cross-page persistence in a browser; both themes screenshotted. |
| Responsive, 320 px reflow | Pass after fixes | See defects found below. |
| Loading, empty, error states | Pass | empty history, rate-limit message beside the form, sign-in-required banner. Loading uses text states ("Checking…", "Loading scan status…"); there is no skeleton shimmer. |
| English only | Pass | no localization switch, no RTL. |

## Defects found by screenshots (axe reported none) and fixed
1. History table clipped on phone and tablet: only the URL column was visible and Risk, Submitted and Inspect were off-screen inside a horizontal scroller. Now stacked cards below 1024 px with labelled fields and an Inspect action.
2. At 768 px the left navigation consumed a third of the width. Sidebar now appears at 1024 px; tablet uses the in-page link row and full width.
3. Sorting was unavailable on small screens (the sort control lived in the hidden table header). Added a "Sort by" select.
4. Submission errors (rate limit, sign-in required) appeared only in the investigation panel, away from the form. They now render under the submit button with `role="alert"`.

## Still open
- No skeleton loaders (text loading states only).
- No assistive-technology testing; no review by a human designer.
