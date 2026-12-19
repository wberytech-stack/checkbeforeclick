# Gate 021B: preserve investigation context and disclose retained results

## Purpose

The founder requested end-to-end closure of CBC security, scalability and premium
design gaps with Claude. [Issue #89](https://github.com/wberytech-stack/checkbeforeclick/issues/89)
coordinates that work. This narrow UX gate starts from verified master
`bb2c7b276f4c2eb50f35d887315dc206623d4094`, on
`feat/gate-021b-investigation-context`. Gate 021A is a separate admission-control
fix and is not included here.

## Defects and resulting behavior

1. Submit URL A and edit the form to B while creation/read is pending: the old
   panel could label A's investigation as B. Inspecting a history row could also
   lose its URL after that row dropped from refreshed history. The selected scan
   now captures its ID and submitted/history URL together, separately from the
   editable form and history list. A validated read supplies the authoritative URL.
2. A transient failure retained old evidence, but Check again immediately removed
   its error message. The warning now remains until a successfully parsed read
   arrives, and retained results explicitly say they may be out of date.
3. A denied or unavailable read without a result looked like ongoing loading.
   An unavailable state now gives a plain-English retry action and explicitly
   states that no safety assessment is available. A real signed-in-to-signed-out
   transition continues to clear selected context, evidence and history.

No palette, artwork, authentication, database, verdict, dependency or paid-provider
behavior changes. The jade/mineral premium design reconciliation remains tracked
in #89; these correctness fixes do not claim visual acceptance.

## Changed files

- `app/azure/page.tsx`
- `scripts/azure-auth/test-investigation-context.mjs`
- `.github/workflows/azure-oidc-validate.yml` (run the offline regression fixture)
- `.agents/state.yaml` (register this gate only)
- This document

## Actual validation

- New handler/render fixture against master source: **failed**, displaying B
  instead of A after submitting A and editing B. This reproduced the real bug.
- Fixture against changed source: **8 groups passed**, including immutable target,
  authoritative server URL, dropped history row, invalid submission, stale warning
  across retry, denied-result clearing, distinct loading, and actual session-effect
  revocation with a late read that must not restore private evidence.
  Command: `node scripts/azure-auth/test-investigation-context.mjs`.
- An independent reviewer initially identified a fixture weakness: display auth
  state was seeded signed in while its authoritative ref was checking. The fixture
  now aligns both and drives a real session-effect response for the late-read
  regression. Independent final rerun: **8 groups passed**, no remaining blocker
  in this narrow fix; diff check and targeted lint also independently passed.
- `tsc --noEmit`: exit 0.
- Targeted ESLint: 0 errors; one inherited `generation.current` cleanup warning.
  The new fixture was changed from CommonJS to ESM after lint rejected require
  imports; no lint rule was disabled.
- Azure-only production webpack build: exit 0, TypeScript and 14/14 static pages.
- No browser hydration, visual screenshot acceptance, live sign-in, live scan,
  database, Azure console or provider call was exercised. The fixture runs the
  actual TSX handlers/effects with controlled hooks and fake responses; it is not
  a browser or production acceptance test.

## State and rollback

The state snapshot still has broader stale Azure/cutover entries, reported in
Gate 021A and #89; this gate registers only its own status. No founder decision
block or Claude-owned handoff is edited.

Leave the draft unmerged to retain current behavior. After a separately approved
release, revert this gate's files to restore previous behavior; no data migration
or database rollback is involved. Merge and deployment remain separate actions.
