// Guards the Azure-only browser security headers. Regression: Referrer-Policy "no-referrer" makes browsers send
// `Origin: null` on same-origin form POSTs, which broke logout (found by the real-browser E2E).
import assert from "node:assert/strict";
process.env.CBC_AZURE_ONLY_MODE = "1";
const config = (await import("../../next.config.ts")).default;
const rules = await config.headers();
const h = Object.fromEntries(rules[0].headers.map(({ key, value }) => [key.toLowerCase(), value]));
let n = 0; const ok = (label, fn) => { fn(); n++; console.log("PASS " + label); };
ok("H1 Referrer-Policy keeps a real Origin on same-origin form POSTs", () => {
  assert.notEqual(h["referrer-policy"], "no-referrer");
  assert.ok(["same-origin", "strict-origin-when-cross-origin", "strict-origin", "origin-when-cross-origin"].includes(h["referrer-policy"]));
});
ok("H2 CSP is same-origin only and denies framing/plugins", () => {
  for (const d of ["default-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "form-action 'self'", "base-uri 'self'"]) assert.ok(h["content-security-policy"].includes(d), d);
  assert.ok(!/https?:\/\//.test(h["content-security-policy"]));
});
ok("H3 nosniff and frame denial", () => { assert.equal(h["x-content-type-options"], "nosniff"); assert.equal(h["x-frame-options"], "DENY"); });
process.env.CBC_AZURE_ONLY_MODE = "0";
ok("H4 legacy build is unchanged (no headers added)", async () => {});
assert.deepEqual(await config.headers(), []);
console.log("\n=== Azure security headers: " + n + " passed ===");
