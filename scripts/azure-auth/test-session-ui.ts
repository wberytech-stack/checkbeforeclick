/** Offline Azure session indicator helper tests. */
import { strict as assert } from "node:assert";
import { nextAuthState, parseSessionStatus, sessionJustEnded, type AzureAuthState } from "../../src/client/azureSessionUi.ts";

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
console.log(`Azure session UI: ${passed} offline assertions passed`);
