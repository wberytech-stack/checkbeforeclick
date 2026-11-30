// Offline validator for the recorded output of scripts/azure-data/verify-schema-011.sql (Gate 008F follow-up).
// Replaces operator attestation as the gate for activating the worker: the evidence is machine-produced by the database, bound to the
// target database, recent, and matches the exact function bodies of migration 011 produced by the repository's disposable harness.
// Never contacts Azure or a database. Usage:
//   node scripts/azure-data/check-schema-evidence.mjs --evidence <file> [--database cbc_cleanstart] [--max-age-hours 24]
// On success prints the SHA-256 of the evidence file: pass it as schemaEvidenceSha256 to azure-url-worker-job.bicep.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
// Windows paths and paths with spaces break `import.meta.url === file://${argv[1]}`, which made the CLI a silent no-op.
export const isMain = (url) => Boolean(process.argv[1]) && path.resolve(fileURLToPath(url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase();

export const EXPECTED = JSON.parse(readFileSync(path.join(import.meta.dirname, "schema-011-expected.json"), "utf8"));
const SECRETISH = [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, /postgres(ql)?:\/\/[^:\s/@]+:[^@\s]+@/i, /AccountKey=/i, /eyJ[A-Za-z0-9_-]{20,}/];

// Decode what psql -o wrote, tolerating a BOM or UTF-16 from a shell redirect.
export function decodeEvidence(buf) {
  let text;
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) text = buf.subarray(2).toString("utf16le");
  else if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) text = buf.subarray(3).toString("utf8");
  else text = buf.toString("utf8");
  return text;
}
export const sha256Of = (buf) => createHash("sha256").update(buf).digest("hex");

export function checkSchemaEvidence(buf, { database = "cbc_cleanstart", maxAgeHours = 24, now = Date.now() } = {}) {
  const problems = [];
  const need = (c, m) => { if (!c) problems.push(m); };
  need(Number.isFinite(maxAgeHours) && maxAgeHours > 0 && maxAgeHours <= 168, "max age must be a finite number of hours between 0 and 168");
  const text = decodeEvidence(buf);
  for (const re of SECRETISH) need(!re.test(text), "evidence contains secret-looking material");
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^(DO|SELECT \d+)$/.test(l)); // psql command tags are not evidence
  need(lines.length === 1, "evidence must be exactly one JSON line from verify-schema-011.sql (found " + lines.length + " lines)");
  let r = null;
  try { r = JSON.parse(lines[lines.length - 1] ?? ""); } catch { need(false, "evidence is not valid JSON"); }
  if (!r || typeof r !== "object") return { problems, sha256: sha256Of(buf) };
  need(r.schema === "cbc.schema-evidence.v1", "unknown evidence schema");
  need(r.script === "verify-schema-011.sql" && r.result === "pass", "evidence is not a passing verify-schema-011.sql record");
  need(r.database === database, `evidence is for database ${JSON.stringify(r.database)}, expected ${database}`);
  need(r.database !== "cbc_prod" && database !== "cbc_prod", "cbc_prod is never an acceptable target");
  const t = Date.parse(r.checkedAtUtc ?? "");
  need(Number.isFinite(t), "checkedAtUtc missing or invalid");
  if (Number.isFinite(t)) {
    need(t <= now + 5 * 60_000, "checkedAtUtc is in the future");
    need(now - t <= maxAgeHours * 3_600_000, `evidence is older than ${maxAgeHours} h; re-run verify-schema-011.sql`);
  }
  const fns = r.functions ?? {};
  need(JSON.stringify(Object.keys(fns).sort()) === JSON.stringify(Object.keys(EXPECTED.functions).sort()), "function set differs from migration 011's expected set");
  for (const [name, md5] of Object.entries(EXPECTED.functions)) need(fns[name] === md5, `function ${name} body differs from the migration 011 build (md5 mismatch)`);
  for (const role of ["cbc_app", "cbc_worker"]) {
    const x = r.roles?.[role];
    need(Boolean(x), `role ${role} missing`);
    if (x) need(x.login === true && x.super === false && x.createdb === false && x.createrole === false && x.bypassrls === false, `role ${role} has forbidden attributes or cannot log in`);
  }
  need(r.roles?.cbc_worker?.inherit === false, "cbc_worker must be NOINHERIT");
  const ck = r.checks ?? {};
  for (const k of EXPECTED.checks) need(ck[k] === true, `check ${k} is not true in the evidence`);
  need(Object.keys(ck).length === EXPECTED.checks.length, "unexpected check set in the evidence");
  need(r.workerMemberOfApp === false && r.appMemberOfWorker === false, "cbc_app and cbc_worker must not be members of each other");
  need(r.tables === EXPECTED.tables && r.rlsTables === EXPECTED.rlsTables, `expected ${EXPECTED.tables} public tables with ${EXPECTED.rlsTables} under RLS (got ${r.tables}/${r.rlsTables})`);
  return { problems, sha256: sha256Of(buf) };
}

if (isMain(import.meta.url)) {
  const arg = (n) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : undefined; };
  if (!arg("evidence")) { console.error("usage: check-schema-evidence.mjs --evidence <file> [--database <name>] [--max-age-hours <n>]"); process.exit(2); }
  const buf = readFileSync(arg("evidence"));
  const { problems, sha256 } = checkSchemaEvidence(buf, { database: arg("database") ?? "cbc_cleanstart", maxAgeHours: Number(arg("max-age-hours") ?? 24) });
  if (problems.length) { for (const p of problems) console.error("REFUSE: " + p); process.exit(1); }
  console.log("schema evidence accepted. schemaEvidenceSha256=" + sha256);
}
