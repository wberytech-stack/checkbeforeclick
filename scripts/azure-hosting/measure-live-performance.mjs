#!/usr/bin/env node
// Live acceptance performance measurement: page load, authentication entrypoint, scan submission, verdict delivery.
// Run by the operator against the STAGING origin. Read-only except scan submissions, which are real scans (each may make one
// paid Web Risk call) and therefore require --allow-provider-calls and are capped at 10.
//   node scripts/azure-hosting/measure-live-performance.mjs --origin https://<staging-origin> [--runs 5] [--allow-provider-calls] [--skip-browser]
// The signed-in session cookie value is read from CBC_PERF_SESSION_COOKIE (never from argv, never printed).
import { pathToFileURL } from "node:url";

export const TARGETS = {
  pageTtfbP95Ms: 800, pageLcpP95Ms: 2500, authStartP95Ms: 500, sessionP95Ms: 500,
  submitP95Ms: 1000,
  // Verdict delivery is bounded by the worker cadence (batch 1 per cron tick): cadence + one minute.
  verdictP95Ms: (5 * 60 + 60) * 1000,
};
export function percentile(values, p) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
}
export function summarize(values) {
  return { n: values.length, p50: percentile(values, 50), p95: percentile(values, 95), max: values.length ? Math.max(...values) : null };
}
export function parseArgs(argv) {
  const a = { runs: 5, allowProviderCalls: false, skipBrowser: false, origin: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--origin") a.origin = argv[++i];
    else if (argv[i] === "--runs") a.runs = Number(argv[++i]);
    else if (argv[i] === "--allow-provider-calls") a.allowProviderCalls = true;
    else if (argv[i] === "--skip-browser") a.skipBrowser = true;
    else throw new Error("unknown argument");
  }
  if (!Number.isInteger(a.runs) || a.runs < 1 || a.runs > 10) throw new Error("--runs must be 1..10");
  const u = new URL(a.origin ?? "");
  const local = u.protocol === "http:" && u.hostname === "127.0.0.1";
  if (!(u.protocol === "https:" || local) || u.pathname !== "/" || u.search || u.hash || u.username) throw new Error("origin must be a bare https origin");
  a.origin = u.origin; a.local = local;
  return a;
}
const now = () => performance.now();
async function timed(fn) { const t = now(); const r = await fn(); return [now() - t, r]; }

export async function measure({ origin, runs, allowProviderCalls, skipBrowser, cookie, timeoutMs = 600000, pollMs = 1000 }) {
  const out = { origin, startedAt: new Date().toISOString(), runs, results: {}, notes: [] };
  const headers = cookie ? { cookie: "__Host-cbc-session=" + cookie } : {};
  // Authentication entrypoint: starting login writes a one-time state row; it makes no paid call.
  const start = [];
  for (let i = 0; i < runs; i++) {
    const [ms, res] = await timed(() => fetch(origin + "/auth/azure/start", { redirect: "manual" }));
    if (res.status === 302 || res.status === 307 || res.status === 303) start.push(ms); else out.notes.push("auth start returned " + res.status);
  }
  out.results.authStart = summarize(start);
  out.notes.push("Entra interactive sign-in time is measured by hand (stopwatch from 'Sign in' click to the signed-in dashboard); record it in the evidence.");
  if (cookie) {
    const sess = [];
    for (let i = 0; i < runs; i++) { const [ms, res] = await timed(() => fetch(origin + "/api/azure/session", { headers })); if (res.ok) sess.push(ms); else out.notes.push("session returned " + res.status); }
    out.results.session = summarize(sess);
  } else out.notes.push("No CBC_PERF_SESSION_COOKIE: authenticated measurements skipped.");
  if (!skipBrowser) {
    try {
      // Playwright is deliberately NOT a repository dependency (AGENTS.md 13). Point CBC_PERF_PLAYWRIGHT_PATH at an
      // installed copy (for example "$(npm root -g)/playwright"), or the browser measurements are skipped.
      const { createRequire } = await import("node:module");
      const pwPath = process.env.CBC_PERF_PLAYWRIGHT_PATH;
      const { chromium } = pwPath ? createRequire(import.meta.url)(pwPath) : await import("playwright");
      const browser = await chromium.launch();
      for (const path of ["/azure/welcome", "/azure"]) {
        const ttfb = [], lcp = [], load = [];
        for (let i = 0; i < runs; i++) {
          const ctx = await browser.newContext();
          if (cookie && path === "/azure") await ctx.addCookies([{ name: "__Host-cbc-session", value: cookie, url: origin, secure: !origin.startsWith("http:") }]);
          const page = await ctx.newPage();
          await page.addInitScript(() => { window.__lcp = 0; new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true }); });
          await page.goto(origin + path, { waitUntil: "load" });
          await page.waitForTimeout(500);
          const t = await page.evaluate(() => { const n = performance.getEntriesByType("navigation")[0]; return { ttfb: n.responseStart, load: n.loadEventEnd, lcp: window.__lcp }; });
          ttfb.push(t.ttfb); load.push(t.load); if (t.lcp) lcp.push(t.lcp);
          await ctx.close();
        }
        out.results["page " + path] = { ttfb: summarize(ttfb), load: summarize(load), lcp: summarize(lcp) };
      }
      await browser.close();
    } catch (e) { out.notes.push("browser measurements skipped: " + (e?.code ?? "playwright unavailable")); }
  }
  if (cookie && allowProviderCalls) {
    const submit = [], verdict = [], statuses = [];
    for (let i = 0; i < runs; i++) {
      const url = "https://example.org/cbc-perf/" + Date.now() + "-" + i;
      const t0 = now();
      const res = await fetch(origin + "/api/azure/scans", { method: "POST", headers: { ...headers, "content-type": "application/json", origin, "sec-fetch-site": "same-origin" }, body: JSON.stringify({ input_type: "url", raw_input: url }) });
      submit.push(now() - t0);
      if (res.status !== 201) { out.notes.push("submission " + i + " returned " + res.status + (res.status === 429 ? " (retry-after " + res.headers.get("retry-after") + ")" : "")); continue; }
      const id = (await res.json()).id ?? (await res.clone().json().catch(() => ({}))).scan?.id;
      if (!id) { out.notes.push("submission response had no id"); continue; }
      let status = "pending";
      while (now() - t0 < timeoutMs) {
        const r = await fetch(origin + "/api/azure/scans/" + id, { headers });
        if (r.ok) { const j = await r.json(); status = j.scan?.status ?? status; if (status === "complete" || status === "failed") break; }
        await new Promise(r2 => setTimeout(r2, pollMs));
      }
      statuses.push(status);
      if (status === "complete" || status === "failed") verdict.push(now() - t0); else out.notes.push("scan " + i + " not terminal within the timeout (this is a failed acceptance data point)");
    }
    out.results.submit = summarize(submit); out.results.verdictDelivery = summarize(verdict);
    out.results.terminalStatuses = statuses;
  } else if (cookie) out.notes.push("Scan submission and verdict delivery skipped: pass --allow-provider-calls (each scan may be a paid Web Risk call; max 10).");
  return out;
}
export function evaluate(r) {
  const checks = [];
  const add = (name, value, limit) => checks.push({ name, value, limit, pass: value !== null && value !== undefined && value <= limit });
  add("auth start p95 ms", r.results.authStart?.p95, TARGETS.authStartP95Ms);
  if (r.results.session) add("session p95 ms", r.results.session.p95, TARGETS.sessionP95Ms);
  for (const k of Object.keys(r.results)) if (k.startsWith("page ")) { add(k + " TTFB p95 ms", r.results[k].ttfb.p95, TARGETS.pageTtfbP95Ms); add(k + " LCP p95 ms", r.results[k].lcp.p95, TARGETS.pageLcpP95Ms); }
  if (r.results.submit) add("scan submission p95 ms", r.results.submit.p95, TARGETS.submitP95Ms);
  if (r.results.verdictDelivery) { add("verdict delivery p95 ms", r.results.verdictDelivery.p95, TARGETS.verdictP95Ms); checks.push({ name: "all scans reached a terminal state", pass: r.results.verdictDelivery.n === r.results.submit.n }); }
  return checks;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = parseArgs(process.argv.slice(2));
  const result = await measure({ ...args, cookie: process.env.CBC_PERF_SESSION_COOKIE || null });
  const checks = evaluate(result);
  console.log(JSON.stringify({ ...result, checks }, null, 2));
  process.exitCode = checks.every(c => c.pass) ? 0 : 1;
}
