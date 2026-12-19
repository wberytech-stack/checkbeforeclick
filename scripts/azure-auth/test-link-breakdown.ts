import assert from "node:assert/strict";
import { linkBreakdown } from "../../src/client/azureLinkBreakdown.ts";
import { verdictKind, formatElapsed } from "../../src/client/azureVerdictUi.ts";
import { readPendingCheckHash, readPendingCheckStored } from "../../src/client/azurePendingCheck.ts";

let count = 0;
function check(name: string, fn: () => void) { fn(); count++; console.log("PASS", name); }

check("main domain after a look-alike prefix", () => {
  const b = linkBreakdown("https://login.northbank.com.account-verify.co/session?id=abc&redirect=x")!;
  assert.equal(b.mainDomain, "account-verify.co");
  assert.equal(b.prefix, "login.northbank.com");
  assert.equal(b.scheme, "https");
  assert.equal(b.path, "/session");
  assert.deepEqual(b.queryKeys, ["id", "redirect"]);
  assert.equal(b.international, false);
});
check("country second-level domains keep three labels", () => {
  assert.equal(linkBreakdown("https://www.shop.co.uk/")!.mainDomain, "shop.co.uk");
  assert.equal(linkBreakdown("https://portal.dewa.gov.ae/")!.mainDomain, "dewa.gov.ae");
  assert.equal(linkBreakdown("https://bank.com.au/")!.mainDomain, "bank.com.au");
});
check("plain two-label host has no prefix", () => {
  const b = linkBreakdown("http://example.org")!;
  assert.equal(b.mainDomain, "example.org");
  assert.equal(b.prefix, null);
  assert.equal(b.scheme, "http");
});
check("query values are never returned", () => {
  const b = linkBreakdown("https://a.example.net/p?token=SECRETVALUE&token=again")!;
  assert.deepEqual(b.queryKeys, ["token"]);
  assert.ok(!JSON.stringify(b).includes("SECRETVALUE"));
});
check("at most 8 query names", () => {
  const q = Array.from({ length: 12 }, (_, i) => `k${i}=1`).join("&");
  assert.equal(linkBreakdown(`https://a.example.net/?${q}`)!.queryKeys.length, 8);
});
check("international host flagged", () => assert.equal(linkBreakdown("https://xn--nrthbank-x2a.com/")!.international, true));
check("long path is cut", () => assert.ok(linkBreakdown("https://a.example.net/" + "p".repeat(400))!.path.endsWith("…")));
for (const raw of ["", "not a url", "ftp://example.com", "javascript:alert(1)", "https://localhost/", "https://127.0.0.1/", "https://[::1]/", "https://x." + "a".repeat(2100)]) {
  check("no breakdown for " + JSON.stringify(raw.slice(0, 30)), () => assert.equal(linkBreakdown(raw), null));
}
check("verdict kinds never include safe", () => {
  assert.equal(verdictKind("pending", null), "checking");
  assert.equal(verdictKind("processing", "dangerous"), "checking");
  assert.equal(verdictKind("failed", null), "unavailable");
  assert.equal(verdictKind("complete", "dangerous"), "dangerous");
  assert.equal(verdictKind("complete", "suspicious"), "caution");
  assert.equal(verdictKind("complete", "safe"), "unconfirmed");
  assert.equal(verdictKind("complete", "unknown"), "unconfirmed");
  assert.equal(verdictKind("complete", null), "unconfirmed");
  assert.equal(verdictKind("weird", "dangerous"), "unavailable");
});
check("elapsed formatting", () => {
  assert.equal(formatElapsed(0), "0:00");
  assert.equal(formatElapsed(42), "0:42");
  assert.equal(formatElapsed(125.9), "2:05");
  assert.equal(formatElapsed(-3), "0:00");
  assert.equal(formatElapsed(Number.NaN), "0:00");
});
check("landing hand-off reads a valid fragment", () => {
  assert.equal(readPendingCheckHash("#check=" + encodeURIComponent("https://login.example-bank.net/a?b=1")), "https://login.example-bank.net/a?b=1");
});
for (const hash of ["", "#", "#check=", "#check=%E0%A4%A", "#other=https%3A%2F%2Fa.example.net", "#check=javascript%3Aalert(1)",
  "#check=" + encodeURIComponent("https://localhost/"), "#check=" + encodeURIComponent("https://u:p@a.example.net/"), "#check=" + "a".repeat(9000)]) {
  check("landing hand-off rejects " + JSON.stringify(hash.slice(0, 30)), () => assert.equal(readPendingCheckHash(hash), null));
}
check("stored hand-off is re-validated", () => {
  assert.equal(readPendingCheckStored(null), null);
  assert.equal(readPendingCheckStored("ftp://a.example.net"), null);
  assert.equal(readPendingCheckStored("https://a.example.net/"), "https://a.example.net/");
});
console.log(`${count} link breakdown and verdict assertions passed`);
