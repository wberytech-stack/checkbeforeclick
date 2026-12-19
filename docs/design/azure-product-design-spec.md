# CheckBeforeClick product design specification (Azure customer experience)

Status: repository-controlled specification. Source: founder requirements of 2026-11-29. The implemented interface is validated against section 10 using real browser screenshots (`docs/design/validation/`). Passing automated accessibility tests is necessary but is **not** visual acceptance.

## 1. Identity
A premium, globally competitive enterprise cybersecurity product. Calm, precise, trustworthy: it communicates risk without alarmism. One visual identity across the landing page (`/azure/welcome`), authentication entry points, and the customer portal (`/azure`).

## 2. Information architecture (Sentinel/Defender-inspired, not copied)
Inspired by the way enterprise security consoles organise work: persistent left navigation, a compact metrics strip, a primary action area, a filterable list and a detail pane. **No Microsoft branding, logos, iconography, colour values, wording or layouts are copied.** The product uses its own name, logo mark, copy and component styling.

Portal regions (desktop):
1. Top bar: product mark, appearance control (Light/Dark/System), account action (Sign in / Sign out).
2. Left navigation (collapsible to icons at desktop width): Overview, Analyze URL, Investigation, Scan history; a short principle card ("a reputation result is one signal, never a guarantee").
3. Overview: heading, a wide command-bar URL submission, then four compact metrics computed once from recent history (recent scans, needs attention, in progress, not confirmed). Gate 020P removed the per-scan metrics that repeated the investigation status.
4. Primary action: the command bar; a link typed on the landing page pre-fills it (URL fragment plus this tab's sessionStorage, never auto-submitted).
5. Investigation and evidence panel: while pending or processing, a progress view with real queue/checking steps and elapsed time; when finished, a large verdict with icon, explanation, recommended action, evidence list, and a link breakdown read only from the submitted link's text (full host name, scheme, path, query names; never fetched, and no inferred owner or "main" domain, which would need a maintained public suffix list).
6. Scan history: search, severity filter, sort, summary counts, per-row Inspect.
Mobile: single column; the navigation collapses to an in-page link row; no horizontal scroll at 320 px.

## 3. Visual language
- Palette ("Midnight & Sand", Gate 020P; premium pass chosen by the founder on 2026-12-19: "premium, confident, a bit luxurious", then "more gold"): light is warm ivory with midnight navy; dark is deep midnight with champagne gold. The action colour (`--az-ac`) is midnight navy in light and champagne gold in dark, with `--az-on-ac` for its text. Gold (`--az-br`, `--az-ac-tx`) is used for the brand mark, section labels, navigation and heading icons, hairline borders (`--az-ln`), the header rule, card top edges and the landing hero light. Gold is never a verdict colour: cyan only for live scan activity; semantic colours only for severity (rose dangerous, amber suspicious, slate neutral). Tokens live in `app/globals.css` as `--az-*` with light and dark values. No decorative gradients on data surfaces; a subtle radial light is allowed on the landing hero only.
- Typography: a system serif (`font-display`: Iowan Old Style, Palatino Linotype, Palatino, Book Antiqua, Georgia; no font file and no network fetch) for display headlines only; Geist Sans (UI and other headings) and Geist Mono (identifiers, URLs), bundled locally under SIL OFL 1.1 (`app/fonts/`). Scale: 12 px captions (never below 4.5:1 contrast), 14 px body, 16 px inputs, 24-40 px headings; slight negative tracking on serif headlines; sentence case.
- Spacing: 4 px grid; cards use 20-24 px padding; consistent 12-16 px gaps; visible hierarchy by weight and size, not by colour alone.
- Iconography: one outline icon family (lucide), decorative icons `aria-hidden`.
- Motion: minimal; all transitions and smooth scrolling are disabled under `prefers-reduced-motion`.

## 4. Verdict truthfulness (hard product rule)
- Verdicts are exactly: Dangerous, Use caution (suspicious), Safety not confirmed (unknown/no match), Check unavailable (failed), Checking (pending/processing). **The interface never says "safe".** Absence from a blocklist is "Safety not confirmed".
- The panel separates **verified evidence** (items returned by the reputation provider, listed individually) from **uncertainty** (explicit copy that no match is not proof, and that a failed check must not be treated as safe).
- Scores or confidence are shown only when the backend supplies them; never fabricated.
- A dangerous verdict advises not opening the link; an unknown verdict advises caution and independent verification.

## 5. Required capabilities
1. Left navigation. 2. Compact security metrics. 3. Prominent URL submission. 4. Searchable and sortable scan history. 5. Severity filters (all, needs attention, in progress, complete, unknown/failed as implemented). 6. Right-side investigation and evidence panel. 7. Persistent appearance setting: Light, Dark, System; stored per browser, shared by landing and portal, works when storage is blocked (for the visit).

## 6. States (all must be designed, not defaulted)
- Loading: session check shows a neutral state (no flash of the wrong auth action); scan polling shows "Checking…"; history shows a skeleton or "Loading".
- Empty: no scans yet, no filter matches, no evidence: each with a helpful sentence and next step.
- Error: sign-in required, session ended, rate limited (with wait time), temporarily unavailable, connection interrupted. Messages are plain language, never leak internals, always offer the next step.

## 7. Accessibility
WCAG 2.2 AA target: skip link is the first tab stop; every control keyboard operable with a visible focus ring; contrast at least 4.5:1 (3:1 for large text and UI components); landmarks and headings in order; names for icon-only controls; no information by colour alone; target size at least 24 px; reflow to 320 px; reduced motion honoured. English only.

## 8. Language
English only. No Arabic, RTL layout or localization switch. `lang="en"`.

## 9. Responsive breakpoints
Phone 320-639, tablet 640-1023 (single column with wider cards), desktop 1024+ (left navigation and two-column analyze/investigate layout), large 1440+ (max content width 1600 px).

## 10. Validation protocol
Screenshots (Playwright, real standalone server, mocked API responses): phone 375x812, tablet 768x1024, desktop 1440x900; light and dark; states: landing, portal signed out, portal signed in with history, investigation with dangerous evidence, unknown verdict, empty history, rate-limit error. A reviewer checks each against sections 2-8 and records pass/fail with notes in `docs/design/validation/README.md`. Automated axe results are supplementary.
