/** Offline Azure session indicator helper tests. */
import { strict as assert } from "node:assert";
import { accountInitials, nextAuthState, parseSessionAccount, parseSessionStatus, sessionJustEnded, type AzureAuthState } from "../../src/client/azureSessionUi.ts";

let passed = 0;
function t(name: string, fn: () => void) { fn(); passed++; console.log("PASS " + name); }
t("exact true is signed_in", () => assert.equal(parseSessionStatus({ authenticated: true }), "signed_in"));
t("exact false is signed_out", () => assert.equal(parseSessionStatus({ authenticated: false }), "signed_out"));
for (const bad of [null, undefined, [], "x", 1, {}, { authenticated: "true" }, { authenticated: 1 }, { authenticated: null }, { authenticated: true, role: "owner" }, { auth: true }]) {
  t(`malformed body is unknown: ${JSON.stringify(bad)}`, () => assert.equal(parseSessionStatus(bad), "unknown"));
}
t("401 is signed_out from any state", () => { for (const s of ["checking", "signed_in", "unknown"] as AzureAuthState[]) assert.equal(nextAuthState(s, 401, null), "signed_out"); });
t("200 true moves to signed_in", () => assert.equal(nextAuthState("checking", 200, { authenticated: true }), "signed_in"));
t("200 false moves to signed_out", () => assert.equal(nextAuthState("signed_in", 200, { authenticated: false }), "signed_out"));
t("503 never signs a user out", () => assert.equal(nextAuthState("signed_in", 503, null), "signed_in"));
t("503 while checking is unknown, not signed_out", () => assert.equal(nextAuthState("checking", 503, null), "unknown"));
t("garbage 200 keeps the known state", () => assert.equal(nextAuthState("signed_in", 200, { x: 1 }), "signed_in"));
t("session end detected only for signed_in to signed_out", () => {
  assert.equal(sessionJustEnded("signed_in", "signed_out"), true);
  for (const p of ["checking", "signed_out", "unknown"] as AzureAuthState[]) assert.equal(sessionJustEnded(p, "signed_out"), false);
  assert.equal(sessionJustEnded("signed_in", "signed_in"), false);
});
// Gate 020O: account display values
const acct = (name: unknown, email: unknown) => ({ authenticated: true, account: { name, email } });
t("signed in with an account is signed_in", () => assert.equal(parseSessionStatus(acct("Ada", "ada@example.com")), "signed_in"));
t("signed in with null name and email is signed_in", () => assert.equal(parseSessionStatus(acct(null, null)), "signed_in"));
for (const bad of [
  { authenticated: false, account: { name: "A", email: null } },
  { authenticated: true, account: null },
  { authenticated: true, account: { name: "A" } },
  { authenticated: true, account: { name: "A", email: null, role: "owner" } },
  { authenticated: true, account: { name: 1, email: null } },
  { authenticated: true, account: { name: "", email: null } },
  { authenticated: true, account: { name: "x".repeat(201), email: null } },
  { authenticated: true, account: { name: "A\u0007", email: null } },
  { authenticated: true, account: { name: "A", email: null }, role: "owner" },
]) {
  t(`malformed account body is unknown: ${JSON.stringify(bad).slice(0, 80)}`, () => {
    assert.equal(parseSessionStatus(bad), "unknown"); assert.equal(parseSessionAccount(bad), null);
  });
}
t("a malformed account never signs a signed-in user out", () => assert.equal(nextAuthState("signed_in", 200, { authenticated: true, account: { x: 1 } }), "signed_in"));
t("parseSessionAccount returns the values", () => assert.deepEqual(parseSessionAccount(acct("Ada", "ada@example.com")), { name: "Ada", email: "ada@example.com" }));
t("initials from two names", () => assert.equal(accountInitials({ name: "Ada Lovelace", email: null }), "AL"));
t("initials from three names use first and last", () => assert.equal(accountInitials({ name: "ada b. lovelace", email: null }), "AL"));
t("initials from one name", () => assert.equal(accountInitials({ name: "Ahmed", email: null }), "AH"));
t("initials from email when no name", () => assert.equal(accountInitials({ name: null, email: "wb.tech@example.com" }), "WB"));
t("initials ignore punctuation-only words", () => assert.equal(accountInitials({ name: "- Ada", email: null }), "AD"));
t("initials keep non-Latin letters", () => assert.equal(accountInitials({ name: "أحمد علي", email: null }), "أع"));
t("initials fall back to ?", () => { assert.equal(accountInitials(null), "?"); assert.equal(accountInitials({ name: null, email: null }), "?"); });
console.log(`Azure session UI: ${passed} offline assertions passed`);
