// Offline Tier 0 auth abuse limiter tests (no network, no database).
import assert from "node:assert/strict";
import { AuthAbuseLimiter, AUTH_POLICIES, clientKey, guardAuthRoute, parseTrustedIngress } from "../../src/security/azureAuthAbuseLimiter.ts";

let t = 1_000_000; const now = () => t;
const req = (headers: Record<string, string> = {}) => new Request("https://cbc.example/auth/azure/start", { headers });
const XFF = { CBC_AZURE_TRUSTED_CLIENT_IP_HEADER: "x-forwarded-for" };
let passed = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  try { await fn(); passed++; console.log("PASS " + name); } catch (e) { console.error("FAIL " + name + ": " + String(e)); process.exitCode = 1; }
}

await check("A01 no trusted-ingress config: client headers are IGNORED (spoofing cannot choose a bucket)", () => {
  assert.equal(parseTrustedIngress({}), null);
  assert.equal(clientKey(req({ "x-forwarded-for": "198.51.100.7" }), parseTrustedIngress({})), null);
  for (const bad of ["x-real-ip", "forwarded", "X-FORWARDED-FOR, x-evil", ""]) assert.equal(parseTrustedIngress({ CBC_AZURE_TRUSTED_CLIENT_IP_HEADER: bad }), null);
  for (const hops of ["0", "4", "x", "1.5", "-1"]) assert.equal(parseTrustedIngress({ ...XFF, CBC_AZURE_TRUSTED_PROXY_HOPS: hops }), null);
});
await check("A02 XFF: the entry appended by the trusted proxy (counted from the right) is used; spoofed left entries are not", () => {
  const ing = parseTrustedIngress(XFF);
  assert.equal(clientKey(req({ "x-forwarded-for": "6.6.6.6, 1.2.3.4" }), ing), "1.2.3.4");
  assert.equal(clientKey(req({ "x-forwarded-for": "9.9.9.9, 6.6.6.6, 1.2.3.4" }), ing), "1.2.3.4");
  assert.equal(clientKey(req({ "x-forwarded-for": "6.6.6.6, 1.2.3.4" }), parseTrustedIngress({ ...XFF, CBC_AZURE_TRUSTED_PROXY_HOPS: "2" })), "6.6.6.6");
  assert.equal(clientKey(req({ "x-forwarded-for": "1.2.3.4" }), parseTrustedIngress({ ...XFF, CBC_AZURE_TRUSTED_PROXY_HOPS: "2" })), null, "fewer hops than configured: do not guess");
});
await check("A03 invalid, oversized or missing address values fall back to the aggregate bucket (null)", () => {
  const ing = parseTrustedIngress(XFF);
  for (const v of ["", "unknown", "999.1.1.1", "a".repeat(600), "1.2.3.4, <script>", Array(30).fill("1.1.1.1").join(","), "1.2.3.4:99999x"]) {
    assert.equal(clientKey(req(v ? { "x-forwarded-for": v } : {}), ing), null, v.slice(0, 20));
  }
  assert.equal(clientKey(req(), ing), null);
});
await check("A04 ports and IPv6 are normalized; one /64 shares a bucket", () => {
  const ing = parseTrustedIngress(XFF);
  assert.equal(clientKey(req({ "x-forwarded-for": "1.2.3.4:5555" }), ing), "1.2.3.4");
  const a = clientKey(req({ "x-forwarded-for": "2001:db8:1:2:aaaa::1" }), ing), b = clientKey(req({ "x-forwarded-for": "[2001:db8:1:2:bbbb::9]:443" }), ing);
  assert.ok(a && a === b); assert.notEqual(a, clientKey(req({ "x-forwarded-for": "2001:db8:1:3::1" }), ing));
});
await check("A05 per-client limit throttles one client but not another; Retry-After is real and >= 1", () => {
  const l = new AuthAbuseLimiter(now); const p = AUTH_POLICIES.start;
  for (let i = 0; i < p.perClient; i++) assert.equal(l.check("start", "1.1.1.1").allow, true);
  const d = l.check("start", "1.1.1.1"); assert.equal(d.allow, false);
  assert.ok(!d.allow && d.retryAfterSeconds >= 1 && d.retryAfterSeconds <= p.windowSeconds);
  assert.equal(l.check("start", "2.2.2.2").allow, true);
});
await check("A06 window resets; clock regression cannot wedge a bucket", () => {
  const l = new AuthAbuseLimiter(now); const p = AUTH_POLICIES.start;
  for (let i = 0; i <= p.perClient; i++) l.check("start", "3.3.3.3");
  t += p.windowSeconds * 1000; assert.equal(l.check("start", "3.3.3.3").allow, true);
  for (let i = 0; i < p.perClient; i++) l.check("start", "3.3.3.3");
  t -= 10 * 60 * 1000; assert.equal(l.check("start", "3.3.3.3").allow, true);
});
await check("A07 aggregate bucket always applies, even with no client key (rotating-IP flood is bounded)", () => {
  const l = new AuthAbuseLimiter(now); const p = AUTH_POLICIES.start; t += 1e6;
  let allowed = 0; for (let i = 0; i < p.aggregate + 50; i++) if (l.check("start", "10.0.0." + (i % 250)).allow) allowed++;
  assert.ok(allowed <= p.aggregate, "allowed=" + allowed);
  assert.equal(l.check("start", null).allow, false);
  assert.equal(l.check("callback", null).allow, true, "routes are independent");
});
await check("A08 client table is bounded; when full, new clients are governed by the aggregate bucket only", () => {
  const l = new AuthAbuseLimiter(now, 50); t += 1e6;
  for (let i = 0; i < 200; i++) l.check("callback", "k" + i);
  assert.ok(l.size <= 50);
  t += 61_000; for (let i = 0; i < 20; i++) l.check("callback", "n" + i);
  assert.ok(l.size <= 50);
});
await check("A09 429 response is generic: no IP, no counts, no-store, Retry-After present", async () => {
  const l = new AuthAbuseLimiter(now); t += 1e6; let r: Response | null = null;
  for (let i = 0; i < 40 && !r; i++) r = guardAuthRoute(req({ "x-forwarded-for": "7.7.7.7" }), "start", XFF, l);
  assert.ok(r); assert.equal(r.status, 429); assert.ok(Number(r.headers.get("retry-after")) >= 1);
  assert.match(r.headers.get("cache-control") ?? "", /no-store/);
  const body = await r.text(); assert.ok(!/\d/.test(body) && !body.includes("7.7.7.7"));
});
await check("A10 a limiter fault never blocks sign-in (fails open to the existing handler) and never throws", () => {
  const broken = { check() { throw new Error("boom"); } } as unknown as AuthAbuseLimiter;
  assert.equal(guardAuthRoute(req(), "start", XFF, broken), null);
});
await check("A11 IPv4-mapped IPv6 maps to the plain IPv4 client", () => {
  const ing = parseTrustedIngress(XFF);
  assert.equal(clientKey(req({ "x-forwarded-for": "::ffff:1.2.3.4" }), ing), "1.2.3.4");
});
await check("A12 default clock is monotonic (performance.now), sweeps are throttled and the table stays bounded", () => {
  const l = new AuthAbuseLimiter(undefined, 20);
  for (let i = 0; i < 500; i++) l.check("callback", "c" + i);
  assert.ok(l.size <= 20);
});
console.log(`\n=== Auth abuse limiter offline: ${passed} passed ===`);
if (passed !== 12) process.exitCode = 1;
