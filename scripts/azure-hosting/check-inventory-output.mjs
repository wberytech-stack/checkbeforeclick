// Verifies the evidence directory produced by inventory-readonly.ps1 (run against fake-az in CI). Offline.
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
const dir = process.argv[2];
assert.ok(dir, "usage: check-inventory-output.mjs <dir>");
const inv0 = () => JSON.parse(readFileSync(path.join(dir, "inventory.json"), "utf8"));
const j = (f) => JSON.parse(readFileSync(path.join(dir, f.endsWith(".json") ? f : f + ".json"), "utf8"));
for (const f of ["E1-account","E2-resources","E3-environment","E4-kv-rbac","E5-kv-secret-names","E6-postgres","E7-databases","E8-kv-roles","E10-deployments","E11-containerapps","E12-jobs","N1-private-link-resources","N2-postgres-network","N3-vnets","N3-vnets-all","N4-private-dns-zones","N5-private-endpoint-connections","N6-provider-network","N6-provider-app","inventory","planned","profile-values","MANIFEST"]) {
  assert.ok(existsSync(path.join(dir, f + ".json")), "missing " + f + ".json");
}
assert.equal(j("E3-environment").vnetConfiguration, null);
assert.deepEqual(j("E5-kv-secret-names"), ["cbc-shared-google-web-risk-api-key"]);
assert.deepEqual(j("E7-databases"), ["postgres", "cbc_prod"]);
assert.deepEqual(j("N1-private-link-resources"), ["postgresqlServer"]);
assert.equal(j("N6-provider-network").registrationState, "Registered");
assert.ok(JSON.stringify(j("N6-provider-app")).length < 1000, "N6 must be projected");
assert.ok(inv0().resources.some((r) => r.name === "vnet-elsewhere"), "subscription-wide virtual networks must reach inventory.json");
assert.equal(j("E6-postgres").auth.activeDirectoryAuth, "Disabled");
assert.equal(j("E6-postgres").backup.backupRetentionDays, 7);
assert.deepEqual(j("E12-jobs"), []);
const inv = j("inventory"); const planned = j("planned");
assert.equal(planned.resources.length, 8);
assert.ok(inv.resources.every((r) => !/^microsoft\.insights\/|vaults\/secrets/i.test(r.type)), "unsupported types must be filtered");
execFileSync(process.execPath, [path.join(import.meta.dirname, "../azure-data/check-deployment-name-collisions.mjs"), path.join(dir, "planned.json"), path.join(dir, "inventory.json")], { stdio: "pipe" }); // the real CLI; throws on any collision
assert.ok(inv.resources.length >= 9, "8 protected + vnet from N3");
assert.ok(j("MANIFEST").files.every((x) => /^[0-9a-f]{64}$/.test(x.sha256)));
const text = ["E1-account","E6-postgres","E4-kv-rbac"].map((f) => readFileSync(path.join(dir, f + ".json"), "utf8")).join("");
assert.ok(!/password"\s*:\s*"[^"]+|accessToken|BEGIN [A-Z ]*PRIVATE KEY/i.test(text), "no secret-looking material in evidence");
console.log("Inventory evidence directory OK: files present, collision guard passes on derived inputs");
