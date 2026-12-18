// Offline test: percentile maths, argument safety, and a full measurement against a local mock server (no network, no paid calls).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { parseArgs, percentile, summarize, measure, evaluate } from "./measure-live-performance.mjs";

assert.equal(percentile([5, 1, 3, 2, 4], 50), 3); assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95), 10); assert.equal(percentile([], 95), null);
assert.deepEqual(summarize([10, 20]), { n: 2, p50: 10, p95: 20, max: 20 });
for (const bad of [[], ["--origin", "http://example.com"], ["--origin", "https://x.example/path"], ["--origin", "https://u:p@x.example"], ["--origin", "https://x.example", "--runs", "11"], ["--origin", "https://x.example", "--runs", "0"], ["--origin", "https://x.example", "--cookie", "abc"]]) {
  assert.throws(() => parseArgs(bad), undefined, JSON.stringify(bad));
}
assert.equal(parseArgs(["--origin", "https://x.example", "--runs", "3"]).runs, 3);

const seen = []; let polls = 0;
const srv = createServer((req, res) => {
  seen.push({ url: req.url, cookie: req.headers.cookie, method: req.method });
  if (req.url === "/auth/azure/start") { res.writeHead(302, { location: "https://login.example/authorize" }); return res.end(); }
  if (req.url === "/api/azure/session") { res.setHeader("content-type", "application/json"); return res.end('{"authenticated":true}'); }
  if (req.url === "/api/azure/scans" && req.method === "POST") { res.writeHead(201, { "content-type": "application/json" }); return res.end('{"id":"11111111-1111-4111-8111-111111111111"}'); }
  if (req.url?.startsWith("/api/azure/scans/")) { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ scan: { status: ++polls % 3 === 0 ? "complete" : "pending" } })); }
  res.writeHead(404); res.end();
});
await new Promise(r => srv.listen(0, "127.0.0.1", r));
const origin = "http://127.0.0.1:" + srv.address().port;
const noProvider = await measure({ origin, runs: 3, allowProviderCalls: false, skipBrowser: true, cookie: "SECRETVALUE", pollMs: 5 });
assert.ok(!seen.some(s => s.method === "POST"), "no scan submitted without --allow-provider-calls");
assert.ok(noProvider.notes.some(n => /--allow-provider-calls/.test(n)));
const full = await measure({ origin, runs: 3, allowProviderCalls: true, skipBrowser: true, cookie: "SECRETVALUE", pollMs: 5 });
assert.equal(full.results.submit.n, 3); assert.equal(full.results.verdictDelivery.n, 3);
assert.ok(!JSON.stringify(full).includes("SECRETVALUE"), "the session cookie value must never appear in output");
assert.ok(evaluate(full).every(c => c.pass), JSON.stringify(evaluate(full)));
const slow = structuredClone(full); slow.results.submit.p95 = 5000; assert.ok(evaluate(slow).some(c => !c.pass));
const stuck = structuredClone(full); stuck.results.verdictDelivery.n = 2; assert.ok(evaluate(stuck).some(c => !c.pass), "a scan that never finishes fails acceptance");
const anon = await measure({ origin, runs: 2, allowProviderCalls: true, skipBrowser: true, cookie: null });
assert.equal(anon.results.submit, undefined);
srv.close();
console.log("Live performance measurement: statistics, argument safety and mock-server run passed (offline)");
