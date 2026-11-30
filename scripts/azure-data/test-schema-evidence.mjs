// Offline tests for check-schema-evidence.mjs. Optional argv[2]: a REAL evidence file from the disposable harness (also mutated here).
import { readFileSync } from "node:fs";
import { checkSchemaEvidence, EXPECTED } from "./check-schema-evidence.mjs";
let passed = 0, failed = 0;
const check = (n, ok, info = "") => { if (ok) { passed++; console.log("PASS " + n); } else { failed++; console.log("FAIL " + n + (info ? " [" + info + "]" : "")); } };
const NOW = Date.parse("2026-12-01T12:00:00Z");
const good = () => ({
  schema: "cbc.schema-evidence.v1", script: "verify-schema-011.sql", result: "pass", checks: Object.fromEntries(EXPECTED.checks.map((k) => [k, true])), database: "cbc_cleanstart", serverVersion: "16.4", checkedAtUtc: "2026-12-01T10:00:00Z",
  functions: { ...EXPECTED.functions },
  roles: { cbc_app: { login: true, super: false, createdb: false, createrole: false, bypassrls: false, inherit: true }, cbc_worker: { login: true, super: false, createdb: false, createrole: false, bypassrls: false, inherit: false } },
  workerMemberOfApp: false, appMemberOfWorker: false, tables: EXPECTED.tables, rlsTables: EXPECTED.rlsTables,
});
const run = (r, opts = {}, raw = null) => checkSchemaEvidence(raw ?? Buffer.from(JSON.stringify(r)), { now: NOW, ...opts }).problems;
check("S01 genuine evidence accepted", run(good()).length === 0, run(good()).join("; "));
check("S02 psql-style spaced JSON with trailing newline accepted", run(null, {}, Buffer.from(JSON.stringify(good(), null, 1).replace(/\n\s*/g, " ") + "\n")).length === 0);
check("S03 UTF-16 LE with BOM (PowerShell redirect) accepted", run(null, {}, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(JSON.stringify(good()) + "\r\n", "utf16le")])).length === 0);
check("S04 UTF-8 BOM accepted", run(null, {}, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify(good()))])).length === 0);
const mut = (name, fn, opts) => { const r = good(); fn(r); const p = run(r, opts); check(name + " -> refused", p.length > 0, "accepted"); };
mut("S10 wrong database", (r) => { r.database = "cbc_test"; });
mut("S11 cbc_prod", (r) => { r.database = "cbc_prod"; }, { database: "cbc_prod" });
mut("S12 stale evidence (25 h)", (r) => { r.checkedAtUtc = "2026-11-30T10:30:00Z"; });
mut("S13 future-dated evidence", (r) => { r.checkedAtUtc = "2026-12-02T10:00:00Z"; });
mut("S14 missing timestamp", (r) => { delete r.checkedAtUtc; });
mut("S15 result is not pass", (r) => { r.result = "fail"; });
mut("S16 wrong script name", (r) => { r.script = "other.sql"; });
mut("S17 unknown schema version", (r) => { r.schema = "v2"; });
mut("S18 function body differs", (r) => { r.functions[Object.keys(r.functions)[0]] = "0".repeat(32) + ":true:"; });
mut("S19 function missing (011 absent)", (r) => { delete r.functions[Object.keys(r.functions).find((k) => k.startsWith("app_provider_budget_reserve"))]; });
mut("S20 unexpected extra function", (r) => { r.functions["app_evil()"] = "0".repeat(32); });
mut("S21 cbc_worker missing", (r) => { delete r.roles.cbc_worker; });
mut("S22 cbc_app BYPASSRLS", (r) => { r.roles.cbc_app.bypassrls = true; });
mut("S23 cbc_worker superuser", (r) => { r.roles.cbc_worker.super = true; });
mut("S24 cbc_worker inherits", (r) => { r.roles.cbc_worker.inherit = true; });
mut("S25 cbc_worker cannot log in", (r) => { r.roles.cbc_worker.login = false; });
mut("S26 worker is member of app", (r) => { r.workerMemberOfApp = true; });
mut("S27 app is member of worker", (r) => { r.appMemberOfWorker = true; });
mut("S28 RLS table count short", (r) => { r.rlsTables -= 1; });
mut("S29 table count differs", (r) => { r.tables += 1; });
mut("S30 empty functions", (r) => { r.functions = {}; });
mut("S37 a recomputed check is false", (r) => { r.checks.worker_has_grants = false; });
mut("S38 unexpected extra check", (r) => { r.checks.extra = true; });
mut("S39 checks block missing", (r) => { delete r.checks; });
mut("S40 SECURITY DEFINER or config changed with identical body", (r) => { const k = Object.keys(r.functions)[0]; r.functions[k] = r.functions[k].replace(":true:", ":false:"); });
mut("S41 function overload hidden under a different signature", (r) => { r.functions["app_claim_scan_jobs(integer)"] = "0".repeat(32) + ":true:"; });
check("S42 psql command tag line 'DO' is not evidence and is tolerated", run(null, {}, Buffer.from("DO\n" + JSON.stringify(good()) + "\n")).length === 0);
check("S43 max age Infinity or 0 or >168 refused", [Infinity, 0, 500, NaN].every((h) => run(good(), { maxAgeHours: h }).length > 0));
{ // CLI must refuse (non-zero, message) from a path containing a space: the old main-guard made it a silent no-op
  const { mkdtempSync, mkdirSync, copyFileSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os"); const { join } = await import("node:path"); const { spawnSync } = await import("node:child_process");
  const base = mkdtempSync(join(tmpdir(), "cbc ev ")); const d = join(base, "a b"); mkdirSync(d);
  for (const f of ["check-schema-evidence.mjs", "schema-011-expected.json"]) copyFileSync(new URL("./" + f, import.meta.url), join(d, f));
  const junk = join(base, "junk.json"); writeFileSync(junk, "junk");
  const r1 = spawnSync(process.execPath, [join(d, "check-schema-evidence.mjs"), "--evidence", junk], { encoding: "utf8" });
  check("S44 CLI from a path with spaces refuses junk with exit 1 and a message (not a silent exit 0)", r1.status === 1 && /REFUSE/.test(r1.stderr), `status=${r1.status} ${r1.stderr}`);
  const r2 = spawnSync(process.execPath, [join(d, "check-schema-evidence.mjs")], { encoding: "utf8" });
  check("S45 CLI without arguments prints usage and exits 2 from a spaced path", r2.status === 2, `status=${r2.status}`);
}
check("S31 two JSON lines refused", run(null, {}, Buffer.from(JSON.stringify(good()) + "\n" + JSON.stringify(good()))).length > 0);
check("S32 not JSON refused", run(null, {}, Buffer.from("migration 011 prerequisite satisfied")).length > 0);
check("S33 empty file refused", run(null, {}, Buffer.from("")).length > 0);
check("S34 secret-looking material refused", run(null, {}, Buffer.from(JSON.stringify({ ...good(), note: "postgres://u:p@h/db" }))).length > 0);
check("S35 max age is honoured (accepted at 3 h with a 4 h limit, refused with 1 h)", run(good(), { maxAgeHours: 4 }).length === 0 && run(good(), { maxAgeHours: 1 }).length > 0);
check("S36 hash changes with any byte", checkSchemaEvidence(Buffer.from("a")).sha256 !== checkSchemaEvidence(Buffer.from("b")).sha256 && /^[0-9a-f]{64}$/.test(checkSchemaEvidence(Buffer.from("a")).sha256));
if (process.argv[2]) {
  const real = readFileSync(process.argv[2]);
  const rec = JSON.parse(real.toString("utf8").trim());
  const ok = checkSchemaEvidence(real, { database: rec.database, now: Date.parse(rec.checkedAtUtc) + 60_000 });
  check("R01 real evidence from the disposable database matches the committed expected bodies", ok.problems.length === 0, ok.problems.join("; "));
  const tamper = JSON.parse(JSON.stringify(rec)); tamper.functions.app_release_scan_job = "f".repeat(32);
  check("R02 tampered real evidence refused", checkSchemaEvidence(Buffer.from(JSON.stringify(tamper)), { database: rec.database, now: Date.parse(rec.checkedAtUtc) + 60_000 }).problems.length > 0);
}
console.log(`\n=== schema evidence validator: ${passed} passed, ${failed} failed ===`);
process.exit(failed ? 1 : 0);
