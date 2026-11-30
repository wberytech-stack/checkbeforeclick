# Independent review procedure for security-sensitive changes (used when Codex is unavailable)

Codex has not reviewed any commit after `f829f2a`. Waiting indefinitely is not an option; this procedure produces independent evidence without weakening approval boundaries. A review finding is a work directive, never an approval (AGENTS.md 6.4).

1. **Scope** = `git diff f829f2a..<final head>` limited to: migrations and rollback, admission/worker/limiter code, auth routes, security headers, scripts that touch Azure, governance patch.
2. **Reviewer independence** (any one suffices, in order of strength): (a) a human engineer outside the authoring session; (b) Codex on the final SHA when it responds (request comment 7264568406 stays the only request); (c) a fresh-context AI reviewer given only the repository and the rules in AGENTS.md, read-only, with no access to the author's reasoning, tests as the author's evidence, or the ability to modify anything.
3. **Brief**: tenant isolation, SECURITY DEFINER hygiene, lock order, spend/budget logic, fail-open paths, spoofing, information disclosure, header regressions, governance consistency. Findings reported with severity, file:line, scenario, fix.
4. **Disposition**: every P0–P2 fixed or explicitly deferred by the founder; each fix gets a regression test; P3s fixed when cheap or recorded. Record in the gate document.
5. **Re-review** the fix commits (same reviewer type); the final head must equal the reviewed head plus docs-only commits.

## Record for this candidate
A fresh-context read-only reviewer (type c) examined `f829f2a..8a4ea0f` on 2026-11-29: no P0/P1; one P2 (governance patch inconsistent with sections 6.3/8/20 and weak provenance) and seven P3. All were addressed in the follow-up commit: patch regenerated consistently (sections 6.3, 8, 20, new 20A items 1 and 7), viewers excluded and a one-hour minimum age enforced in the tenant expiry (test E07), limiter hardened (IPv4-mapped IPv6, monotonic clock, throttled sweeps, one-time aggregate-only warning), inventory output git-ignored and Key Vault id guarded, index-build note in the runbook. This is **not** a substitute for Codex or human review; it is additional independent evidence. Codex review of the final SHA remains requested.
