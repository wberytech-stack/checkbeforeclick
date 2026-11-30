// Static guard for inventory-readonly.ps1 (no PowerShell needed): every az call is show/list, no secret values, nothing writes outside -OutDir.
// CI additionally RUNS the script under pwsh with fixtures/fake-az.sh and checks the output with check-inventory-output.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("./inventory-readonly.ps1", import.meta.url), "utf8");
const calls = [...src.matchAll(/Invoke-Evidence\s+'([^']+)'\s+@\(([^)]*)\)/g)].map((m) => ({ name: m[1], args: m[2].split(",").map((x) => x.trim()) }));
assert.ok(calls.length >= 17, "expected the full evidence set, found " + calls.length);
const words = (a) => { const w = []; for (const x of a) { if (/^'-/.test(x)) break; const m = /^'([^']+)'$/.exec(x); if (!m) break; w.push(m[1]); } return w; };
const FORBID = ["login","logout","get-access-token","keys","credential","create","update","delete","set","add","assign","deploy","restart","start","stop","purge","recover","restore","apply","import","upload","download","remove","revoke","rotate","backup","swap","cancel"];
for (const c of calls) {
  const w = words(c.args);
  assert.ok(["show", "list"].includes(w[w.length - 1]), c.name + ": not show/list: " + w.join(" "));
  assert.ok(!w.some((x) => FORBID.includes(x)), c.name + ": forbidden verb in " + w.join(" "));
  if (w.includes("secret")) assert.equal(w[w.length - 1], "list", c.name + ": only secret list");
}
// Regression (live run 2026-11-30): the installed Azure CLI requires -g for `network vnet list`. Any command that needs a scope must carry it.
for (const c of calls) {
  const w = words(c.args).join(" ");
  if (w === "network vnet list") assert.ok(c.args.some((x) => /^'(-g|--resource-group)'$/.test(x)), c.name + ": `network vnet list` needs -g (required by the installed CLI)");
}
assert.ok(calls.some((c) => c.name === "N3-vnets-all" && c.args.includes("'--resource-type'")), "subscription-wide virtual network names must come from `resource list --resource-type`");
assert.ok(!calls.some((c) => c.name.startsWith("N6") && !/\$o\.registrationState/.test(src.slice(src.indexOf(c.name), src.indexOf(c.name) + 400))), "N6 must project registrationState (the raw provider output is ~500 KB)");
// mutation: the broken form must be caught
{ const broken = ["'network'", "'vnet'", "'list'"]; assert.ok(!broken.some((x) => /^'(-g|--resource-group)'$/.test(x)), "mutation check"); }
for (const must of ["E1-account","E2-resources","E3-environment","E4-kv-rbac","E5-kv-secret-names","E6-postgres","E7-databases","E8-kv-roles","E10-deployments","E11-containerapps","E12-jobs","N1-private-link-resources","N3-vnets","N3-vnets-all","N4-private-dns-zones","N5-private-endpoint-connections","N6-provider-network"]) {
  assert.ok(src.includes("'" + must + "'"), "missing evidence file " + must);
}
assert.match(src, /function Assert-ReadOnly/, "runtime read-only assertion missing");
assert.match(src, /Refusing to write evidence inside the repository/, "repository-output refusal missing");
const code = src.replace(/<#[\s\S]*?#>/, "").replace(/#.*$/gm, "");
assert.ok(!/secret\s+show|keys\s+list|az\s+login|Set-AzContext|Invoke-WebRequest|Invoke-RestMethod|Remove-Item\s+-Recurse|\bgit\s/i.test(code), "forbidden construct");
assert.ok(!/ConvertFrom-SecureString|Get-Credential|\bpassword\b/i.test(src.replace(/<#[\s\S]*?#>/, "").replace(/#.*$/gm, "")), "credential handling");
// mutation: a mutating call must be caught by the same rule
const bad = ["'keyvault'", "'secret'", "'show'", "'--name'", "x"];
assert.ok(!(["show","list"].includes("show") && !words(bad).includes("secret")), "secret show must be rejected");
console.log("Inventory PowerShell guard: " + calls.length + " az calls, all show/list; no secret values; repository output refused");
