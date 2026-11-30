// Offline validator for live-target evidence produced by verify-live-target.ps1 (operational stage R11, after the schema evidence).
// Binds, in one file: the authenticated Azure server identity, the worker and web identity principal IDs, the database-side mapping of
// cbc_worker and cbc_app to those principals, database isolation facts, the unchanged firewall, and the SHA-256 of the schema evidence.
// Never contacts Azure or a database. Usage:
//   node scripts/azure-data/check-live-target-evidence.mjs --profile <profile.json> --evidence <live-target-evidence.json> --schema-evidence <schema-011-evidence.json>
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { decodeEvidence, checkSchemaEvidence, isMain } from "./check-schema-evidence.mjs";

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SECRETISH = [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, /postgres(ql)?:\/\/[^:\s/@]+:[^@\s]+@/i, /AccountKey=/i, /eyJ[A-Za-z0-9_-]{20,}/, /"accessToken"/i];
const lc = (s) => String(s ?? "").toLowerCase();
const ipv4 = (s) => { const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(String(s)); return m ? ((+m[1] * 256 + +m[2]) * 256 + +m[3]) * 256 + +m[4] : NaN; };

// Facts printed by verify-live-target.sql
export function checkDatabaseFacts(f, { database = "cbc_cleanstart", requireProd = true } = {}) {
  const problems = [];
  const need = (c, m) => { if (!c) problems.push(m); };
  need(f && f.database === database, `connected database is ${JSON.stringify(f?.database)}, expected ${database}`);
  need(database !== "cbc_prod" && f?.database !== "cbc_prod", "cbc_prod is never an acceptable target");
  const i = f?.isolation ?? {};
  if (requireProd) need(i.prodExists === true, "cbc_prod not found on this server: wrong server for the planned isolation check");
  if (i.prodExists === true) need(i.appCreateOnProd === false && i.workerCreateOnProd === false, "cbc_app or cbc_worker can CREATE in cbc_prod");
  need(i.appCreateInPublic === false && i.workerCreateInPublic === false, "a runtime role can CREATE in the public schema");
  need(i.appOwnedObjects === 0 && i.workerOwnedObjects === 0, "a runtime role owns objects (objects must be owned by the schema owner)");
  need(i.databaseOwnerIsRuntimeRole === false, "a runtime role owns the database");
  return problems;
}

export function checkLiveTargetEvidence(buf, { profile, schemaEvidence, workerPrincipalId, now = Date.now(), maxAgeHours = 24, expectFirewallRules = ["admin-current-ip"], requireProd = true } = {}) {
  const problems = [];
  const need = (c, m) => { if (!c) problems.push(m); };
  const text = decodeEvidence(buf);
  for (const re of SECRETISH) need(!re.test(text), "live-target evidence contains secret-looking material");
  let r = null;
  try { r = JSON.parse(text.trim()); } catch { need(false, "live-target evidence is not valid JSON"); }
  if (!r || typeof r !== "object") return { problems, sha256: createHash("sha256").update(buf).digest("hex") };
  need(r.schema === "cbc.live-target-evidence.v1", "unknown live-target evidence schema");
  const t = Date.parse(r.collectedUtc ?? "");
  need(Number.isFinite(t) && t <= now + 5 * 60_000 && now - t <= maxAgeHours * 3_600_000 && Number.isFinite(maxAgeHours) && maxAgeHours > 0 && maxAgeHours <= 168, `live-target evidence missing, future-dated or older than ${maxAgeHours} h`);

  // authenticated server identity
  const rg = profile?.resourceGroup, srv = profile?.existing?.postgresServerName;
  const wantId = `/subscriptions/${profile?.subscriptionId}/resourceGroups/${rg}/providers/Microsoft.DBforPostgreSQL/flexibleServers/${srv}`;
  const s = r.server ?? {};
  need(lc(s.resourceId) === lc(wantId), "server resource ID is not the profile's PostgreSQL server");
  need(lc(s.fqdn) === lc(profile?.database?.host), "server FQDN differs from the profile's database host");
  need(lc(r.connection?.host) === lc(profile?.database?.host) && r.connection?.sslmode === "verify-full", "the live connection was not made to the profile's host with verify-full TLS");
  need(s.state === "Ready", "server is not Ready");
  need(s.activeDirectoryAuth === "Enabled", "Entra authentication is not enabled on the server");
  const names = (s.firewallRules ?? []).map((x) => x.name).sort();
  need(JSON.stringify(names) === JSON.stringify([...expectFirewallRules].sort()), `firewall rules changed: expected only ${expectFirewallRules.join(",")}, found ${names.join(",") || "none"}`);
  for (const x of s.firewallRules ?? []) {
    const a = ipv4(x.startIpAddress), b = ipv4(x.endIpAddress);
    need(Number.isFinite(a) && Number.isFinite(b) && a !== 0 && b - a < 256, `firewall rule ${x.name} is broader than a /24 or is an allow-Azure rule`);
  }

  // database isolation
  need(r.database?.database === profile?.database?.name, "evidence database differs from the profile's database");
  for (const p of checkDatabaseFacts(r.database, { database: profile?.database?.name, requireProd })) need(false, p);

  // identities and the database-side mapping
  const w = r.identities?.worker ?? {}, web = r.identities?.web ?? {};
  need(w.name === profile?.worker?.workerIdentityName && web.name === profile?.web?.webIdentityName, "identity names differ from the profile");
  need(GUID.test(String(w.principalId)) && GUID.test(String(web.principalId)) && w.principalId !== web.principalId, "worker and web principal IDs must be distinct GUIDs");
  if (workerPrincipalId !== undefined) need(lc(w.principalId) === lc(workerPrincipalId), "worker principal ID differs from the one supplied to the guard (--principal-id)");
  const ids = (m) => (Array.isArray(m?.objectIds) ? m.objectIds.map(lc) : []);
  need(r.mapping?.worker?.role === "cbc_worker" && ids(r.mapping.worker).length === 1 && ids(r.mapping.worker)[0] === lc(w.principalId), "cbc_worker is not mapped to exactly the worker identity's principal ID");
  need(r.mapping?.web?.role === "cbc_app" && ids(r.mapping.web).length === 1 && ids(r.mapping.web)[0] === lc(web.principalId), "cbc_app is not mapped to exactly the web identity's principal ID");

  // binding to the schema evidence
  if (!Buffer.isBuffer(schemaEvidence)) need(false, "the schema evidence file is required to bind the live-target evidence to it");
  else {
    const sha = createHash("sha256").update(schemaEvidence).digest("hex");
    need(r.schemaEvidenceSha256 === sha, "live-target evidence is not bound to this schema evidence file (SHA-256 differs)");
    const se = checkSchemaEvidence(schemaEvidence, { database: profile?.database?.name, maxAgeHours, now });
    for (const x of se.problems) need(false, "schema evidence: " + x);
  }
  return { problems, sha256: createHash("sha256").update(buf).digest("hex") };
}

if (isMain(import.meta.url)) {
  const arg = (n) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : undefined; };
  const facts = arg("facts");
  if (facts) { // harness: validate the raw SQL output shape against a disposable database
    const f = JSON.parse(readFileSync(facts, "utf8").trim());
    const p = checkDatabaseFacts(f, { database: arg("database") ?? "cbc_cleanstart", requireProd: process.argv.includes("--require-prod") });
    if (p.length) { for (const x of p) console.error("REFUSE: " + x); process.exit(1); }
    console.log("database isolation facts accepted"); process.exit(0);
  }
  if (!arg("profile") || !arg("evidence") || !arg("schema-evidence")) { console.error("usage: check-live-target-evidence.mjs --profile <p.json> --evidence <f> --schema-evidence <f> [--principal-id <guid>]"); process.exit(2); }
  const { problems, sha256 } = checkLiveTargetEvidence(readFileSync(arg("evidence")), { profile: JSON.parse(readFileSync(arg("profile"), "utf8")), schemaEvidence: readFileSync(arg("schema-evidence")), workerPrincipalId: arg("principal-id") });
  if (problems.length) { for (const x of problems) console.error("REFUSE: " + x); process.exit(1); }
  console.log("live-target evidence accepted. liveTargetEvidenceSha256=" + sha256);
}
