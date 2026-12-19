import assert from "node:assert/strict";
import { validateSubmittedUrl, parseScanCreated, parseScanRead, scanPresentation, DELAYED_AFTER_SECONDS, WAIT_TIMEOUT_MESSAGE } from "../../src/client/azureScanUi.ts";

import { parseAzureThemePreference, resolveAzureDarkTheme } from "../../src/client/azureTheme.ts";

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
let count = 0;
function check(name: string, fn: () => void) { fn(); count++; console.log("PASS", name); }
check("accept canonical HTTPS URL", () => assert.equal(validateSubmittedUrl(" https://example.com/a "), "https://example.com/a"));
for (const raw of ["javascript:alert(1)", "file:///etc/passwd", "ftp://example.com", "https://user:pass@example.com", "https://example.com/#secret", "https://example.com/\nfoo", ""]) {
  check("reject malformed or unsupported URL", () => assert.equal(validateSubmittedUrl(raw), null));
}
for (const raw of ["http://localhost/path", "https://127.0.0.1", "https://[::1]/",
  "https://service.internal", "https://demo.example", "https://site.onion",
  "https://example.com:8443", "https://user@example.com", "https://example.com\\\\@evil.com"]) {
  check("reject URLs the Azure worker cannot scan", () => assert.equal(validateSubmittedUrl(raw), null));
}
check("accept canonical creation ID", () => assert.equal(parseScanCreated({ id: ID, status: "pending" }), ID));
for (const body of [null, {}, { id: ID.toUpperCase(), status: "pending" }, { id: ID, status: "complete" }]) {
  check("reject malformed creation response", () => assert.throws(() => parseScanCreated(body)));
}
const payload = { scan: { id: ID, input_type: "url", raw_input: "https://example.com", status: "complete", verdict: "unknown", ai_explanation: "No listed threats.", recommended_action: "Use caution." }, evidence: [] };
check("parse tenant-filtered read shape", () => assert.equal(parseScanRead(payload, ID).scan.id, ID));
check("preserve evidence-backed explanation", () => assert.equal(parseScanRead(payload, ID).scan.ai_explanation, "No listed threats."));
check("preserve recommended action", () => assert.equal(parseScanRead(payload, ID).scan.recommended_action, "Use caution."));
check("reject oversized explanation", () => assert.throws(() => parseScanRead({ ...payload, scan: { ...payload.scan, ai_explanation: "x".repeat(4001) } }, ID)));
check("reject mismatched scan ID", () => assert.throws(() => parseScanRead(payload, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")));
check("reject wrong scan type", () => assert.throws(() => parseScanRead({ ...payload, scan: { ...payload.scan, input_type: "email" } }, ID)));
for (const status of [null, 0, {}, [], { toString: () => "complete" }]) {
  check("reject non-string scan status", () => assert.throws(() => parseScanRead({ ...payload, scan: { ...payload.scan, status } }, ID)));
}
for (const status of ["pending", "processing", "complete", "failed"]) {
  check("accept documented scan status", () => assert.equal(parseScanRead({ ...payload, scan: { ...payload.scan, status } }, ID).scan.status, status));
}
for (const verdict of ["benign", "SAFE", "", "malicious", 42, {}, []]) {
  check("reject unsupported verdict response", () => assert.throws(() => parseScanRead({ ...payload, scan: { ...payload.scan, verdict } }, ID)));
}
for (const verdict of [null, "safe", "suspicious", "dangerous", "unknown"]) {
  check("accept documented verdict response", () => assert.equal(parseScanRead({ ...payload, scan: { ...payload.scan, verdict } }, ID).scan.verdict, verdict));
}
check("reject unbounded evidence", () => assert.throws(() => parseScanRead({ ...payload, evidence: Array(501).fill({ title: "a", detail: null }) }, ID)));
check("reject malformed evidence", () => assert.throws(() => parseScanRead({ ...payload, evidence: [{ title: 7, detail: null }] }, ID)));
check("unknown verdict never says safe", () => assert.match(scanPresentation(payload.scan as ReturnType<typeof parseScanRead>["scan"]).label, /not confirmed/i));
check("failed scan never says safe", () => assert.match(scanPresentation({ ...payload.scan, status: "failed" } as ReturnType<typeof parseScanRead>["scan"]).description, /not assume/i));
check("dangerous result explicitly warns", () => assert.match(scanPresentation({ ...payload.scan, verdict: "dangerous" } as ReturnType<typeof parseScanRead>["scan"]).label, /do not open/i));
for (const status of ["pending", "processing", "failed"] as const) {
  for (const verdict of ["dangerous", "suspicious"] as const) {
    check(`${status} cannot display an actual ${verdict} warning`, () => {
      const result = scanPresentation({ ...payload.scan, status, verdict } as ReturnType<typeof parseScanRead>["scan"]);
      assert.doesNotMatch(result.label, /dangerous|use caution|elevated risk/i);
      assert.doesNotMatch(result.description, /signals (were detected|suggest)/i);
    });
  }
}
check("a completed suspicious scan can display its actual warning", () => {
  const result = scanPresentation({ ...payload.scan, status: "complete", verdict: "suspicious" } as ReturnType<typeof parseScanRead>["scan"]);
  assert.equal(result.label, "Use caution");
});
check("dangerous verdict does not invent a threat-intelligence source", () => {
  const description = scanPresentation({ ...payload.scan, verdict: "dangerous" } as ReturnType<typeof parseScanRead>["scan"]).description;
  assert.match(description, /high-risk signals/i);
  assert.doesNotMatch(description, /known threat|threat intelligence reported/i);
});
for (const value of ["light", "dark", "system"] as const) {
  check("accept supported theme preference", () => assert.equal(parseAzureThemePreference(value), value));
}
for (const value of [null, "", "DARK", "unknown", "__proto__"]) {
  check("invalid or absent preference falls back to system", () => assert.equal(parseAzureThemePreference(value), "system"));
}
check("dark preference is dark even on a light system", () => assert.equal(resolveAzureDarkTheme("dark", false), true));
check("light preference stays light on a dark system", () => assert.equal(resolveAzureDarkTheme("light", true), false));
check("system preference follows dark OS setting", () => assert.equal(resolveAzureDarkTheme("system", true), true));
check("system preference follows light OS setting", () => assert.equal(resolveAzureDarkTheme("system", false), false));
console.log(`Azure scan UI: ${count} offline assertions passed`);

const pendingScan = { ...payload.scan, status: "pending", verdict: null, ai_explanation: null, recommended_action: null } as ReturnType<typeof parseScanRead>["scan"];
check("in-progress scan never resembles a verdict and states it is not assessed", () => {
  const p = scanPresentation(pendingScan, 5);
  assert.match(p.label, /Checking/); assert.match(p.description, /not been assessed/i); assert.doesNotMatch(p.label + p.description, /\b(safe|no threat)\b(?! it)/i);
});
check("a delayed queue is disclosed plainly and never implies safety", () => {
  const p = scanPresentation(pendingScan, DELAYED_AFTER_SECONDS);
  assert.match(p.label, /waiting/i); assert.match(p.description, /not been assessed/i); assert.match(p.description, /do not treat it as safe/i);
  assert.equal(scanPresentation(pendingScan, DELAYED_AFTER_SECONDS - 1).label, "Checking…");
});
check("processing and pending are presented identically; completed scans ignore wait time", () => {
  assert.deepEqual(scanPresentation({ ...pendingScan, status: "processing" } as typeof pendingScan, 200), scanPresentation(pendingScan, 200));
  assert.deepEqual(scanPresentation(payload.scan as typeof pendingScan, 9999), scanPresentation(payload.scan as typeof pendingScan, 0));
});
check("failed or expired scan says no assessment was completed", () => {
  const p = scanPresentation({ ...pendingScan, status: "failed", verdict: "unknown" } as typeof pendingScan);
  assert.match(p.description, /no safety assessment was completed/i); assert.match(p.description, /do not assume/i);
});
check("polling timeout message says not complete, not assessed, not safe", () => {
  assert.match(WAIT_TIMEOUT_MESSAGE, /not complete/i); assert.match(WAIT_TIMEOUT_MESSAGE, /NOT been assessed/); assert.match(WAIT_TIMEOUT_MESSAGE, /not treat it as safe/i);
});
