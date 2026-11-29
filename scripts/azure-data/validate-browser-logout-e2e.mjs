// REAL browser -> real standalone Next server -> real disposable PostgreSQL: authenticated UI, URL submission,
// logout click and server-side session revocation. Loopback only; a throwaway self-signed TLS terminator
// (localhost) stands in for the Container Apps ingress because the session cookie is `__Host-` + Secure and the
// public origin must be https. No Azure, Entra or external network. Run via run-disposable-db.sh with
// CBC_BROWSER_E2E=1 after `CBC_AZURE_ONLY_MODE=1 next build` (needs .next/standalone) and Playwright installed.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import https from "node:https";
import http from "node:http";
import pg from "pg";
import { createUnpersistedAzureSessionToken, AZURE_SESSION_COOKIE_NAME } from "../../src/security/azureSession.ts";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
for (const key of ["CBC_DATABASE_URL", "CBC_TEST_OWNER_URL"]) {
  if (!process.env[key] || new URL(process.env[key]).hostname !== "127.0.0.1") throw new Error("Requires disposable loopback PostgreSQL: " + key);
}
const APP_PORT = 3951, TLS_PORT = 8451, ORIGIN = "https://localhost:" + TLS_PORT;
const work = mkdtempSync(join(tmpdir(), "cbc-e2e-"));
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost",
  "-addext", "subjectAltName=DNS:localhost", "-keyout", join(work, "k.pem"), "-out", join(work, "c.pem")], { stdio: "ignore" });
const app = new pg.Pool({ connectionString: process.env.CBC_DATABASE_URL, max: 3 });
const owner = new pg.Client({ connectionString: process.env.CBC_TEST_OWNER_URL });
let passed = 0; const check = (label, fn) => { fn(); passed++; console.log("PASS " + label); };
let server, proxy, browser;
try {
  await owner.connect();
  const subject = "browser-e2e-user";
  const { token, digest } = createUnpersistedAzureSessionToken();
  await app.query("SELECT * FROM public.app_sign_in($1,$2,$3,$4)", [process.env.CBC_TEST_ISSUER, subject, null, "Browser E2E"]);
  const made = await app.query("SELECT public.app_create_auth_session($1,$2,$3,$4::bigint) AS ok",
    [process.env.CBC_TEST_ISSUER, subject, digest, Math.floor(Date.now() / 1000) + 3600]);
  assert.equal(made.rows[0].ok, true);

  server = spawn("node", [".next/standalone/server.js"], { env: {
    PATH: process.env.PATH, PORT: String(APP_PORT), HOSTNAME: "127.0.0.1", NODE_ENV: "production", CBC_AZURE_ONLY_MODE: "1",
    CBC_DATABASE_URL: process.env.CBC_DATABASE_URL, CBC_DATABASE_AUTH: "password", CBC_DATABASE_SSL: "false",
    CBC_AZURE_PUBLIC_ORIGIN: ORIGIN, CBC_AZURE_OIDC_ISSUER: process.env.CBC_TEST_ISSUER, CBC_AZURE_OIDC_CLIENT_ID: "e2e",
    CBC_AZURE_OIDC_STATE_ACTIVE_KID: "k1", CBC_AZURE_OIDC_STATE_KEYS: "k1:" + Buffer.alloc(32, 9).toString("base64url"),
  }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://127.0.0.1:${APP_PORT}/api/healthz`)).ok) break; } catch {} await new Promise(r => setTimeout(r, 200)); }
  proxy = https.createServer({ key: readFileSync(join(work, "k.pem")), cert: readFileSync(join(work, "c.pem")) }, (req, res) => {
    const up = http.request({ host: "127.0.0.1", port: APP_PORT, method: req.method, path: req.url, headers: req.headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on("error", () => { res.statusCode = 502; res.end(); }); req.pipe(up);
  }).listen(TLS_PORT);

  browser = await chromium.launch();
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  await ctx.addCookies([{ name: AZURE_SESSION_COOKIE_NAME, value: token, url: ORIGIN, httpOnly: true, secure: true }]);
  const page = await ctx.newPage();
  const consoleErrors = []; page.on("console", m => { if (/Content Security|Refused/i.test(m.text())) consoleErrors.push(m.text()); });
  await page.goto(ORIGIN + "/azure");
  await page.getByRole("button", { name: "Sign out" }).waitFor({ timeout: 8000 });
  check("BL01 real browser with a valid session sees the signed-in UI (Sign out, no Sign in link)", () => {});
  assert.equal(await page.getByRole("link", { name: "Sign in", exact: true }).count(), 0);

  await page.fill("#scan-url", "https://example.org/e2e-logout");
  await page.getByRole("button", { name: /Analyze URL/ }).click();
  await page.getByText("https://example.org/e2e-logout").first().waitFor({ timeout: 8000 });
  const rows = await owner.query("SELECT count(*)::int AS n FROM public.scans WHERE raw_input = 'https://example.org/e2e-logout'");
  check("BL02 authenticated URL submission from the browser created a tenant scan", () => assert.equal(rows.rows[0].n, 1));

  const before = await ctx.request.get(ORIGIN + "/api/azure/history");
  check("BL03 history API answers 200 while signed in", () => assert.equal(before.status(), 200));

  await Promise.all([page.waitForURL(ORIGIN + "/azure"), page.getByRole("button", { name: "Sign out" }).click()]);
  try { await page.getByRole("link", { name: "Sign in", exact: true }).first().waitFor({ timeout: 8000 }); }
  catch (e) { console.error("DIAG url=" + page.url() + " text=" + (await page.locator("body").innerText()).slice(0, 600).replace(/\n+/g, " | ")); throw e; }
  check("BL04 after clicking Sign out the UI shows Sign in and no Sign out", () => {});
  assert.equal(await page.getByRole("button", { name: "Sign out" }).count(), 0);
  const cookies = await ctx.cookies(ORIGIN);
  check("BL05 the session cookie is cleared in the browser", () => assert.ok(!cookies.some(c => c.name === AZURE_SESSION_COOKIE_NAME && c.value)));
  const row = await owner.query("SELECT revoked_at FROM public.auth_sessions WHERE token_digest = $1", [digest]);
  check("BL06 the session row is revoked in PostgreSQL", () => { assert.equal(row.rows.length, 1); assert.ok(row.rows[0].revoked_at); });
  const stolen = await ctx.request.get(ORIGIN + "/api/azure/history", { headers: { cookie: AZURE_SESSION_COOKIE_NAME + "=" + token } });
  check("BL07 replaying the OLD token (stolen cookie) is rejected server-side: 401", () => assert.equal(stolen.status(), 401));
  const st = await ctx.request.get(ORIGIN + "/api/azure/session");
  check("BL08 session status endpoint reports unauthenticated", async () => {});
  assert.deepEqual(await st.json(), { authenticated: false });
  await page.goBack().catch(() => {}); await page.waitForTimeout(1500);
  const stale = await page.getByRole("button", { name: "Sign out" }).count();
  check("BL09 browser Back does not resurrect a signed-in UI", () => assert.equal(stale, 0));
  check("BL10 no CSP violations during the whole flow", () => assert.deepEqual(consoleErrors, []));
  console.log("\n=== Browser logout and revocation (real PostgreSQL): " + passed + " passed ===");
} finally {
  await browser?.close().catch(() => {}); proxy?.close(); server?.kill();
  await Promise.all([app.end(), owner.end().catch(() => {})]); rmSync(work, { recursive: true, force: true });
}
