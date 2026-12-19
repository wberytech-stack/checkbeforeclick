// Gate 008D: offline self-tests for check-cleanstart-whatif.mjs and the cutover profile. No Azure, no secrets:
// what-if documents are synthetic, in the Azure CLI shape (status, changes[{resourceId, changeType, after}],
// potentialChanges, diagnostics), built from the resources azure-only-web.bicep / azure-url-worker-job.bicep declare.
// Run: node scripts/azure-data/test-cleanstart-whatif.mjs
import { readFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { EXPECTED as EXP_SCHEMA } from "./check-schema-evidence.mjs";
import { checkWhatIf, validateProfile, expectedIds, ROLE, COMPILED_PRINCIPAL, checkCompiledPrincipals, checkCompiledNetwork, checkCompiledWebApp, checkCompiledWorkerJob, MASKED, parseCidr } from "./check-cleanstart-whatif.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const read = (f) => readFileSync(path.join(ROOT, f), "utf8");
let passed = 0, failed = 0;
function check(name, ok, info = "") {
  if (ok) { passed++; console.log("PASS " + name); } else { failed++; console.log("FAIL " + name + (info ? "  [" + info + "]" : "")); }
}
const clone = (x) => structuredClone(x);

// ---------------------------------------------------------------- the committed profile
const repoProfile = JSON.parse(read("infra/azure/cleanstart/cutover-profile.json"));
check("P01 committed profile is structurally valid (placeholders allowed)", validateProfile(repoProfile, { requireComplete: false }).length === 0,
  validateProfile(repoProfile, { requireComplete: false }).join("; "));
// 2026-12-16: the founder's evidence filled publicOrigin and the OIDC values, so the committed
// profile must now be complete. The placeholder refusal is still proven on a copy with them reverted.
check("P02a committed profile is complete for real evidence", validateProfile(repoProfile, { requireComplete: true }).length === 0,
  validateProfile(repoProfile, { requireComplete: true }).join("; "));
const placeholderProfile = JSON.parse(JSON.stringify(repoProfile));
for (const k of ["publicOrigin", "oidcIssuer", "oidcClientId"]) placeholderProfile.web[k] = "REQUIRED:" + k;
{
  const incomplete = validateProfile(placeholderProfile, { requireComplete: true });
  check("P02 a profile is refused for real evidence while REQUIRED placeholders remain",
    incomplete.some((m) => m.includes("REQUIRED placeholders")) && ["web.publicOrigin", "web.oidcIssuer", "web.oidcClientId"].every((k) => incomplete.join(" ").includes(k)) && !incomplete.join(" ").includes("subscriptionId") && !incomplete.join(" ").includes("tenantId"));
}
{
  const coll = read("scripts/azure-data/check-deployment-name-collisions.mjs");
  const listed = [...coll.matchAll(/\['(Microsoft\.[^']+)','([^']+)'\]/g)].map((m) => (m[1] + "/" + m[2]).toLowerCase()).sort();
  const prof = repoProfile.protectedExisting.map((r) => (r.type + "/" + r.name).toLowerCase()).sort();
  check("P03 protectedExisting matches check-deployment-name-collisions.mjs exactly", JSON.stringify(listed) === JSON.stringify(prof) && listed.length === 8, listed.join(","));
}
{
  const web = read("infra/azure/hosting/azure-only-web.bicep");
  const worker = read("infra/azure/hosting/azure-url-worker-job.bicep");
  const params = (src) => new Set([...src.matchAll(/^param (\w+)/gm)].map((m) => m[1]));
  const wp = params(web), kp = params(worker);
  check("P04 every profile web field is a parameter of azure-only-web.bicep", Object.keys(repoProfile.web).every((k) => wp.has(k)), [...Object.keys(repoProfile.web)].filter((k) => !wp.has(k)).join(","));
  check("P05b worker template declares the Gate 008F opt-ins as parameters (default off)", kp.has("provisionWorkerIdentity") && kp.has("schemaPrerequisitesVerified") && /param provisionWorkerIdentity bool = false/.test(worker) && /param schemaPrerequisitesVerified bool = false/.test(worker));
check("P05 every profile worker field is a parameter of azure-url-worker-job.bicep", Object.keys(repoProfile.worker).every((k) => kp.has(k)), [...Object.keys(repoProfile.worker)].filter((k) => !kp.has(k)).join(","));
  // literals the guard relies on must still be what the templates emit (drift between guard and IaC)
  check("P06 web template literals match the guard (image repo, secret names, DB role, env, ingress)",
    web.includes("/cbc-azure-web@sha256:${webImageSha256}") && ["'oidc-state-keys'", "'oidc-client-private-key'", "'oidc-client-certificate'"].every((s) => web.includes(s)) &&
    web.includes("'postgres://cbc_app@${databaseHost}:5432/${databaseName}'") && web.includes("allowInsecure: false") && web.includes("maxReplicas: 1") &&
    web.includes(`acrPullRole = '${ROLE.acrPull}'`) && web.includes(`kvSecretsUserRole = '${ROLE.kvSecretsUser}'`) && web.includes("{ name: 'HOSTNAME', value: '0.0.0.0' }"));
  check("P07 worker template literals match the guard (image repo, secret, DB role, schedule, no retries)",
    worker.includes("/cbc-azure-worker@sha256:${workerImageSha256}") && worker.includes("name: 'web-risk-key'") &&
    worker.includes("'postgres://cbc_worker@${databaseHost}:5432/${databaseName}'") && worker.includes("replicaRetryLimit: 0") &&
    worker.includes(`roleAcrPull = '${ROLE.acrPull}'`) && worker.includes(`roleKeyVaultSecretsUser = '${ROLE.kvSecretsUser}'`));
}

// ---------------------------------------------------------------- a filled test profile (fake GUIDs)
const p = clone(repoProfile);
p.subscriptionId = "11111111-2222-4333-8444-555555555555";
p.tenantId = "66666666-7777-4888-8999-000000000000";
p.web.publicOrigin = "https://app.cbc.example";
p.web.oidcIssuer = "https://cbctenant.ciamlogin.com/66666666-7777-4888-8999-000000000000/v2.0";
p.web.oidcClientId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
check("P08 a filled profile is accepted", validateProfile(p, { requireComplete: true }).length === 0, validateProfile(p, { requireComplete: true }).join("; "));
const ids = expectedIds(p);
const DIGEST = "a".repeat(64);
const GUIDS = ["0f0e0d0c-0b0a-4909-8807-060504030201", "1f0e0d0c-0b0a-4909-8807-060504030201", "2f0e0d0c-0b0a-4909-8807-060504030201", "3f0e0d0c-0b0a-4909-8807-060504030201"];
// principalId as the compiled Bicep emits it (verified against az bicep 0.48.1 output; CI re-checks with --compiled-drift)
const role = (scope, r, i, principalId = COMPILED_PRINCIPAL("webIdentityName")) => ({ resourceId: `${scope}/providers/Microsoft.Authorization/roleAssignments/${GUIDS[i]}`, changeType: "Create",
  after: { properties: { roleDefinitionId: ids.roleDef(r), principalType: "ServicePrincipal", principalId } } });
const wrole = (scope, r, i) => role(scope, r, i, COMPILED_PRINCIPAL("workerIdentityName"));
const kvUrl = (n) => `https://${p.existing.keyVaultName}.vault.azure.net/secrets/${n}`;
const webAfter = () => ({
  identity: { type: "UserAssigned", userAssignedIdentities: { [ids.webIdentity]: {} } },
  properties: {
    managedEnvironmentId: ids.newEnvironment,
    configuration: {
      activeRevisionsMode: "Single",
      ingress: { external: true, targetPort: 3000, transport: "auto", allowInsecure: false },
      registries: [{ server: `${p.existing.registryName}.azurecr.io`, identity: ids.webIdentity }],
      secrets: [
        { name: "oidc-state-keys", keyVaultUrl: kvUrl(p.web.oidcStateSecretName), identity: ids.webIdentity },
        { name: "oidc-client-private-key", keyVaultUrl: kvUrl(p.web.oidcClientKeySecretName), identity: ids.webIdentity },
        { name: "oidc-client-certificate", keyVaultUrl: kvUrl(p.web.oidcClientCertSecretName), identity: ids.webIdentity },
      ],
    },
    template: {
      containers: [{
        name: "azure-web", image: `${p.existing.registryName}.azurecr.io/cbc-azure-web@sha256:${DIGEST}`,
        env: [
          { name: "CBC_AZURE_ONLY_MODE", value: "1" }, { name: "CBC_AZURE_PUBLIC_ORIGIN", value: p.web.publicOrigin },
          { name: "CBC_AZURE_OIDC_ISSUER", value: p.web.oidcIssuer }, { name: "CBC_AZURE_OIDC_CLIENT_ID", value: p.web.oidcClientId },
          { name: "CBC_AZURE_OIDC_STATE_ACTIVE_KID", value: "k1" }, { name: "CBC_AZURE_OIDC_STATE_KEYS", secretRef: "oidc-state-keys" },
          { name: "CBC_AZURE_OIDC_CLIENT_PRIVATE_KEY_PEM_B64", secretRef: "oidc-client-private-key" },
          { name: "CBC_AZURE_OIDC_CLIENT_CERT_PEM_B64", secretRef: "oidc-client-certificate" },
          { name: "CBC_DATABASE_URL", value: `postgres://cbc_app@${p.database.host}:5432/${p.database.name}` },
          { name: "CBC_DATABASE_AUTH", value: "entra" },
          { name: "AZURE_CLIENT_ID", value: `[reference('${p.web.webIdentityName}').clientId]` },
          { name: "PORT", value: "3000" }, { name: "HOSTNAME", value: "0.0.0.0" },
        ],
      }],
      scale: { minReplicas: 0, maxReplicas: 1 },
    },
  },
});
const webWhatIf = () => ({
  status: "Succeeded", error: null, potentialChanges: [], diagnostics: [{ level: "Info", code: "NestedDeploymentShortCircuited" }],
  changes: [
    { resourceId: ids.webIdentity, changeType: "Create", after: { name: p.web.webIdentityName } },
    role(ids.registry, ROLE.acrPull, 0),
    role(ids.secret(p.web.oidcStateSecretName), ROLE.kvSecretsUser, 1),
    role(ids.secret(p.web.oidcClientKeySecretName), ROLE.kvSecretsUser, 2),
    role(ids.secret(p.web.oidcClientCertSecretName), ROLE.kvSecretsUser, 3),
    { resourceId: ids.webApp, changeType: "Create", after: webAfter() },
    { resourceId: `${ids.rg}/providers/Microsoft.App/containerApps/ca-cbc-web-stg-cc-001`, changeType: "Ignore" },
  ],
});
// Gate 008F follow-up: recorded verify-schema-011.sql evidence bound to the job by SHA-256.
const EV_NOW = Date.parse("2026-12-01T12:00:00Z");
const evidenceRecord = () => ({
  schema: "cbc.schema-evidence.v1", script: "verify-schema-011.sql", result: "pass", checks: Object.fromEntries(EXP_SCHEMA.checks.map((k) => [k, true])), database: "cbc_cleanstart", serverVersion: "16.4", checkedAtUtc: "2026-12-01T10:00:00Z",
  functions: { ...EXP_SCHEMA.functions },
  roles: { cbc_app: { login: true, super: false, createdb: false, createrole: false, bypassrls: false, inherit: true }, cbc_worker: { login: true, super: false, createdb: false, createrole: false, bypassrls: false, inherit: false } },
  workerMemberOfApp: false, appMemberOfWorker: false, tables: EXP_SCHEMA.tables, rlsTables: EXP_SCHEMA.rlsTables,
});
const EVIDENCE = Buffer.from(JSON.stringify(evidenceRecord()));
const EVIDENCE_SHA = createHash("sha256").update(EVIDENCE).digest("hex");
const WORKER_PID = "11111111-2222-4333-8444-555555555555", WEB_PID = "66666666-7777-4888-8999-aaaaaaaaaaaa";
const liveTargetRecord = (schemaBuf, pid = WORKER_PID) => ({
  schema: "cbc.live-target-evidence.v1", collectedUtc: "2026-12-01T10:30:00Z",
  schemaEvidenceSha256: createHash("sha256").update(schemaBuf).digest("hex"),
  server: { resourceId: `/subscriptions/${p.subscriptionId}/resourceGroups/${p.resourceGroup}/providers/Microsoft.DBforPostgreSQL/flexibleServers/${p.existing.postgresServerName}`, fqdn: p.database.host, state: "Ready", activeDirectoryAuth: "Enabled",
    firewallRules: [{ name: "admin-current-ip", startIpAddress: "203.0.113.0", endIpAddress: "203.0.113.255" }] },
  connection: { host: p.database.host, sslmode: "verify-full" },
  database: { database: p.database.name, serverVersion: "16.4", isolation: { prodExists: true, appCreateOnProd: false, workerCreateOnProd: false, appConnectProd: false, workerConnectProd: false, appCreateInPublic: false, workerCreateInPublic: false, appOwnedObjects: 0, workerOwnedObjects: 0, databaseOwnerIsRuntimeRole: false } },
  identities: { worker: { name: p.worker.workerIdentityName, principalId: pid }, web: { name: p.web.webIdentityName, principalId: WEB_PID } },
  mapping: { worker: { role: "cbc_worker", objectIds: [pid] }, web: { role: "cbc_app", objectIds: [WEB_PID] } },
});
const liveTargetFor = (schemaBuf, pid) => Buffer.from(JSON.stringify(liveTargetRecord(schemaBuf, pid ?? WORKER_PID)));
const workerAfter = () => ({
  tags: { project: "checkbeforeclick", component: "url-worker", schemaEvidenceSha256: EVIDENCE_SHA },
  identity: { type: "UserAssigned", userAssignedIdentities: { [ids.workerIdentity]: {} } },
  properties: {
    environmentId: ids.newEnvironment,
    configuration: {
      triggerType: "Schedule", scheduleTriggerConfig: { cronExpression: p.worker.scheduleCron, parallelism: 1, replicaCompletionCount: 1 },
      replicaTimeout: 180, replicaRetryLimit: 0,
      registries: [{ server: `${p.existing.registryName}.azurecr.io`, identity: ids.workerIdentity }],
      secrets: [{ name: "web-risk-key", keyVaultUrl: kvUrl(p.worker.webRiskSecretName), identity: ids.workerIdentity }],
    },
    template: { containers: [{ name: "url-worker", image: `${p.existing.registryName}.azurecr.io/cbc-azure-worker@sha256:${DIGEST}`, env: [
      { name: "CBC_WORKER_DATABASE_URL", value: `postgres://cbc_worker@${p.database.host}:5432/${p.database.name}` },
      { name: "CBC_WORKER_AZURE_CLIENT_ID", value: `[reference('${p.worker.workerIdentityName}').clientId]` },
      { name: "AZURE_CLIENT_ID", value: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff" },
      { name: "CBC_WEB_RISK_API_KEY", secretRef: "web-risk-key" },
      { name: "CBC_WORKER_PROVIDER_DAILY_CAP", value: String(p.worker.providerDailyCap) },
      { name: "CBC_WORKER_PROVIDER_MONTHLY_CAP", value: String(p.worker.providerMonthlyCap) },
      { name: "CBC_WORKER_BATCH_SIZE", value: String(p.worker.workerBatchSize) },
      { name: "CBC_WORKER_CONCURRENCY", value: String(p.worker.workerConcurrency) },
      { name: "CBC_WORKER_MAX_WORK_MS", value: String(p.worker.workerMaxWorkMs) },
    ] }] },
  },
});
const workerWhatIf = () => ({
  status: "Succeeded", potentialChanges: [], diagnostics: [],
  changes: [
    { resourceId: ids.workerIdentity, changeType: "NoChange" },
    wrole(ids.registry, ROLE.acrPull, 0),
    wrole(ids.secret(p.worker.webRiskSecretName), ROLE.kvSecretsUser, 1),
    { resourceId: ids.workerJob, changeType: "Create", after: workerAfter() },
  ],
});
const runLT = (mut) => { const r = liveTargetRecord(EVIDENCE); mut(r); return checkWhatIf(p, workerWhatIf(), { component: "worker", enabled: true, imageDigest: DIGEST, principalId: WORKER_PID, schemaEvidence: EVIDENCE, liveTarget: Buffer.from(JSON.stringify(r)), now: EV_NOW }).problems; };
const run = (w, component = "web", enabled = true, digest = DIGEST, profile = p, principalId = (component === "worker" && enabled ? WORKER_PID : undefined), evidence = (component === "worker" && enabled ? EVIDENCE : undefined), liveTarget = (component === "worker" && enabled ? liveTargetFor(evidence ?? EVIDENCE, principalId) : undefined)) => checkWhatIf(profile, w, { component, enabled, imageDigest: digest, principalId, schemaEvidence: evidence, liveTarget, now: EV_NOW }).problems;

// ---------------------------------------------------------------- positives
check("W01 exact web provisioning what-if is accepted", run(webWhatIf()).length === 0, run(webWhatIf()).join("; "));
check("W02 exact worker provisioning what-if is accepted", run(workerWhatIf(), "worker").length === 0, run(workerWhatIf(), "worker").join("; "));
check("W03 deployWeb=false what-if with no changes is accepted", run({ status: "Succeeded", changes: [] }, "web", false, undefined).length === 0);
check("W04 deployWeb=false what-if that would still create something is refused",
  run({ status: "Succeeded", changes: [{ resourceId: ids.webIdentity, changeType: "Create" }] }, "web", false, undefined).length > 0);

// Gate 008F: identity-only stage (component worker-identity), then the job over an already-existing identity.
const identityWhatIf = (changeType = "Create") => ({ status: "Succeeded", potentialChanges: [], diagnostics: [], changes: [{ resourceId: ids.workerIdentity, changeType }] });
check("W05 identity-only worker stage (Create, no digest needed) is accepted", run(identityWhatIf(), "worker-identity", true, undefined).length === 0, run(identityWhatIf(), "worker-identity", true, undefined).join("; "));
check("W06 identity-only re-run (NoChange) is idempotent and accepted", run(identityWhatIf("NoChange"), "worker-identity", true, undefined).length === 0, run(identityWhatIf("NoChange"), "worker-identity", true, undefined).join("; "));
check("W09 identity-only stage needs no schema evidence", run(identityWhatIf(), "worker-identity", true, undefined).length === 0);
check("W08 worker job deployment over an identity reported as Ignore is accepted", run((() => { const w = workerWhatIf(); w.changes[0].changeType = "Ignore"; return w; })(), "worker").length === 0);
check("W07 worker job deployment over the pre-existing identity (NoChange) is accepted", run(workerWhatIf(), "worker").length === 0);

const mutate = (base, fn) => { const w = base(); fn(w); return w; };
const webApp = (w) => w.changes.find((c) => c.resourceId === ids.webApp).after;
const webEnv = (w) => webApp(w).properties.template.containers[0].env;
const job = (w) => w.changes.find((c) => c.resourceId === ids.workerJob).after;

// ---- Gate 008D hardening: principal binding (lead review 6899949127) --------------------------------------------
const WEB_PRINCIPAL = "9a9a9a9a-1b1b-4c2c-8d3d-4e4e4e4e4e4e";
const setPrincipal = (w, value, which = 1) => { w.changes[which].after.properties.principalId = value; };
const lit = (name) => `[reference(resourceId('Microsoft.ManagedIdentity/userAssignedIdentities', '${name}'), '2023-01-31').principalId]`;
const fullId = (name) => `[reference('${ids.rg}/providers/Microsoft.ManagedIdentity/userAssignedIdentities/${name}', '2023-01-31').principalId]`;
{
  const w = webWhatIf(); for (let i = 1; i <= 4; i++) setPrincipal(w, WEB_PRINCIPAL, i);
  check("W05 concrete principal GUIDs equal to the supplied --principal-id are accepted", run(w, "web", true, DIGEST, p, WEB_PRINCIPAL).length === 0, run(w, "web", true, DIGEST, p, WEB_PRINCIPAL).join("; "));
  const l = webWhatIf(); for (let i = 1; i <= 4; i++) setPrincipal(l, lit(p.web.webIdentityName), i);
  check("W06 literal-name form for the intended identity is accepted", run(l).length === 0, run(l).join("; "));
  const f = webWhatIf(); for (let i = 1; i <= 4; i++) setPrincipal(f, fullId(p.web.webIdentityName), i);
  check("W07 full-resource-ID form for the intended identity is accepted", run(f).length === 0, run(f).join("; "));
  const ok = { resources: [0, 1].map(() => ({ type: "Microsoft.Authorization/roleAssignments", name: "x", properties: { principalType: "ServicePrincipal", principalId: COMPILED_PRINCIPAL("webIdentityName") } })) };
  const bad = structuredClone(ok); bad.resources[1].properties.principalId = COMPILED_PRINCIPAL("workerIdentityName");
  check("W08 compiled-drift check accepts the template's own identity and refuses another", checkCompiledPrincipals(ok, "webIdentityName").problems.length === 0 &&
    checkCompiledPrincipals(bad, "webIdentityName").problems.length === 1 && checkCompiledPrincipals({ resources: [] }, "webIdentityName").problems.length === 1);
}
// ---- Gate 020A step 5: the shape real Azure what-if output takes (founder's PC, 2026-12-16) ---------------------------
// reference()/format() left unresolved for the existing registry and vault, secret names and secretRefs masked as
// "*******", and no principalType on role assignments. Masked and missing fields are proven from the compiled template.
const loginExpr = `reference('${ids.registry}', '2023-07-01').loginServer`;
const kvExpr = (n) => `[format('{0}secrets/{1}', reference('${ids.vault}', '2023-07-01').vaultUri, '${n}')]`;
const realWhatIf = () => {
  const w = webWhatIf();
  for (let i = 1; i <= 4; i++) delete w.changes[i].after.properties.principalType;
  const a = w.changes[5].after.properties;
  a.configuration.registries[0].server = `[${loginExpr}]`;
  a.configuration.secrets = [p.web.oidcStateSecretName, p.web.oidcClientKeySecretName, p.web.oidcClientCertSecretName]
    .map((n) => ({ identity: ids.webIdentity, keyVaultUrl: kvExpr(n), name: MASKED }));
  const c = a.template.containers[0];
  c.image = `[format('{0}/cbc-azure-web@sha256:{1}', ${loginExpr}, '${DIGEST}')]`;
  for (const e of c.env) if (e.secretRef) e.secretRef = MASKED;
  c.env.find((e) => e.name === "AZURE_CLIENT_ID").value = `[reference('${ids.webIdentity}', '2023-01-31').clientId]`;
  return w;
};
// Compiled web template in the form az bicep build emits (non-symbolic); CI re-checks the real output with --compiled-drift.
const compiledWeb = () => ({
  $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
  resources: [
    { type: "Microsoft.ManagedIdentity/userAssignedIdentities", name: "[parameters('webIdentityName')]" },
    ...[0, 1, 2, 3].map(() => ({ type: "Microsoft.Authorization/roleAssignments", name: "x", properties: { principalType: "ServicePrincipal", principalId: COMPILED_PRINCIPAL("webIdentityName") } })),
    { type: "Microsoft.App/containerApps", name: "[parameters('webAppName')]", properties: { configuration: {
      secrets: [["oidc-state-keys", "oidcStateSecretName"], ["oidc-client-private-key", "oidcClientKeySecretName"], ["oidc-client-certificate", "oidcClientCertSecretName"]].map(([name, param]) => ({
        name, keyVaultUrl: `[format('{0}secrets/{1}', reference(resourceId('Microsoft.KeyVault/vaults', parameters('keyVaultName')), '2023-07-01').vaultUri, parameters('${param}'))]`,
        identity: "[resourceId('Microsoft.ManagedIdentity/userAssignedIdentities', parameters('webIdentityName'))]" })) },
      template: { containers: [{ name: "azure-web", env: [
        { name: "CBC_AZURE_ONLY_MODE", value: "1" },
        { name: "CBC_AZURE_OIDC_STATE_KEYS", secretRef: "oidc-state-keys" },
        { name: "CBC_AZURE_OIDC_CLIENT_PRIVATE_KEY_PEM_B64", secretRef: "oidc-client-private-key" },
        { name: "CBC_AZURE_OIDC_CLIENT_CERT_PEM_B64", secretRef: "oidc-client-certificate" },
      ] }] } } },
  ],
});
const runC = (w, compiledTemplate = compiledWeb(), digest = DIGEST) => checkWhatIf(p, w, { component: "web", enabled: true, imageDigest: digest, compiledTemplate, now: EV_NOW }).problems;
{
  check("R01 committed-shape compiled web template passes the compiled check", checkCompiledWebApp(compiledWeb()).length === 0, checkCompiledWebApp(compiledWeb()).join("; "));
  check("R02 the real what-if shape is accepted with the compiled template", runC(realWhatIf()).length === 0, runC(realWhatIf()).join("; "));
  const without = run(realWhatIf());
  check("R03 the real what-if shape is refused without the compiled template", without.length === 10 && without.every((m) => /compiled-template/.test(m)), without.join("; "));
  check("R04 the synthetic resolved what-if still passes with or without the compiled template", run(webWhatIf()).length === 0 && runC(webWhatIf()).length === 0, run(webWhatIf()).concat(runC(webWhatIf())).join("; "));
  check("R05 a compiled template is refused for the network component",
    checkWhatIf(p, { status: "Succeeded", changes: [] }, { component: "network", enabled: false, compiledTemplate: compiledWeb(), now: EV_NOW }).problems.some((m) => m.includes("only defined for the web and worker components")));
  check("R06 the compiled web template is refused as the worker template",
    checkWhatIf(p, workerWhatIf(), { component: "worker", enabled: true, imageDigest: DIGEST, principalId: WORKER_PID, schemaEvidence: EVIDENCE, liveTarget: liveTargetFor(EVIDENCE, WORKER_PID), compiledTemplate: compiledWeb(), now: EV_NOW }).problems.some((m) => m.startsWith("compiled template:")));
}
const app = (w) => w.changes[5].after.properties;
const cweb = (edit) => { const t = compiledWeb(); edit(t); return t; };
const capp = (t) => t.resources.find((r) => r.type === "Microsoft.App/containerApps").properties;
const realNegatives = [
  ["R10 registry expression for another registry", () => runC(mutate(realWhatIf, (w) => { app(w).configuration.registries[0].server = `[reference('${ids.rg}/providers/Microsoft.ContainerRegistry/registries/crother001', '2023-07-01').loginServer]`; }))],
  ["R11 registry expression with extra text", () => runC(mutate(realWhatIf, (w) => { app(w).configuration.registries[0].server = `[concat(${loginExpr}, '.evil')]`; }))],
  ["R12 image expression with another digest", () => runC(mutate(realWhatIf, (w) => { app(w).template.containers[0].image = `[format('{0}/cbc-azure-web@sha256:{1}', ${loginExpr}, '${"b".repeat(64)}')]`; }))],
  ["R13 image expression for another repository", () => runC(mutate(realWhatIf, (w) => { app(w).template.containers[0].image = `[format('{0}/cbc-azure-worker@sha256:{1}', ${loginExpr}, '${DIGEST}')]`; }))],
  ["R14 image expression on another registry", () => runC(mutate(realWhatIf, (w) => { app(w).template.containers[0].image = `[format('{0}/cbc-azure-web@sha256:{1}', reference('${ids.rg}/providers/Microsoft.ContainerRegistry/registries/crother001', '2023-07-01').loginServer, '${DIGEST}')]`; }))],
  ["R15 Key Vault secrets swapped in position", () => runC(mutate(realWhatIf, (w) => { const s = app(w).configuration.secrets; [s[0], s[1]] = [s[1], s[0]]; }))],
  ["R16 Key Vault URL in another vault", () => runC(mutate(realWhatIf, (w) => { app(w).configuration.secrets[2].keyVaultUrl = `[format('{0}secrets/{1}', reference('${ids.rg}/providers/Microsoft.KeyVault/vaults/kv-other-001', '2023-07-01').vaultUri, '${p.web.oidcClientCertSecretName}')]`; }))],
  ["R17 Key Vault URL to an unrelated secret", () => runC(mutate(realWhatIf, (w) => { app(w).configuration.secrets[0].keyVaultUrl = kvExpr("cbc-web-risk-api-key"); }))],
  ["R18 a fourth masked secret", () => runC(mutate(realWhatIf, (w) => { app(w).configuration.secrets.push({ identity: ids.webIdentity, keyVaultUrl: kvExpr(p.web.oidcStateSecretName), name: MASKED }); }))],
  ["R19 a masked secret resolved with another identity", () => runC(mutate(realWhatIf, (w) => { app(w).configuration.secrets[1].identity = `${ids.rg}/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id-cbc-web-cc-001`; }))],
  ["R20 principalType present but null", () => runC(mutate(realWhatIf, (w) => { w.changes[2].after.properties.principalType = null; }))],
  ["R21 principalType Group with the compiled template", () => runC(mutate(realWhatIf, (w) => { w.changes[3].after.properties.principalType = "Group"; }))],
  ["R22 a masked secretRef on a variable that should be plain", () => runC(mutate(realWhatIf, (w) => { app(w).template.containers[0].env.find((e) => e.name === "CBC_AZURE_OIDC_ISSUER").secretRef = MASKED; }))],
  ["R30 compiled: secret-backed variables swapped", () => runC(realWhatIf(), cweb((t) => { const env = capp(t).template.containers[0].env; env[1].secretRef = "oidc-client-private-key"; env[2].secretRef = "oidc-state-keys"; }))],
  ["R31 compiled: secret reads the wrong Key Vault parameter", () => runC(realWhatIf(), cweb((t) => { capp(t).configuration.secrets[0].keyVaultUrl = capp(t).configuration.secrets[0].keyVaultUrl.replace("oidcStateSecretName", "oidcClientKeySecretName"); }))],
  ["R32 compiled: secret names reordered", () => runC(realWhatIf(), cweb((t) => { const s = capp(t).configuration.secrets; [s[0].name, s[2].name] = [s[2].name, s[0].name]; }))],
  ["R33 compiled: role assignment principalType Group", () => runC(realWhatIf(), cweb((t) => { t.resources[2].properties.principalType = "Group"; }))],
  ["R34 compiled: a role assignment bound to the worker identity", () => runC(realWhatIf(), cweb((t) => { t.resources[3].properties.principalId = COMPILED_PRINCIPAL("workerIdentityName"); }))],
  ["R35 compiled: only three role assignments", () => runC(realWhatIf(), cweb((t) => { t.resources.splice(4, 1); }))],
  ["R36 compiled: an extra secret-backed variable", () => runC(realWhatIf(), cweb((t) => { capp(t).template.containers[0].env.push({ name: "CBC_EXTRA", secretRef: "oidc-state-keys" }); }))],
  ["R37 compiled: an inline secret value", () => runC(realWhatIf(), cweb((t) => { capp(t).configuration.secrets[1].value = "x"; }))],
  ["R38 compiled: the worker template given as the web template", () => runC(realWhatIf(), { $schema: "x", resources: [{ type: "Microsoft.App/jobs" }] })],
];
for (const [name, fn] of realNegatives) {
  let problems = [];
  let threw = null;
  try { problems = fn(); } catch (e) { threw = e; }
  check(name + " -> refused", threw === null && problems.length > 0, threw ? "test threw: " + threw.message : "");
}
// ---- Gate 020A: the same real what-if shape for the worker job ---------------------------------------------------
const realWorkerWhatIf = () => {
  const w = workerWhatIf();
  for (const i of [1, 2]) delete w.changes[i].after.properties.principalType;
  const a = w.changes[3].after.properties;
  a.configuration.registries[0].server = `[${loginExpr}]`;
  a.configuration.secrets = [{ identity: ids.workerIdentity, keyVaultUrl: kvExpr(p.worker.webRiskSecretName), name: MASKED }];
  const c = a.template.containers[0];
  c.image = `[format('{0}/cbc-azure-worker@sha256:{1}', ${loginExpr}, '${DIGEST}')]`;
  c.env.find((e) => e.name === "CBC_WEB_RISK_API_KEY").secretRef = MASKED;
  return w;
};
const compiledWorker = () => ({
  $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
  resources: [
    { type: "Microsoft.ManagedIdentity/userAssignedIdentities", name: "[parameters('workerIdentityName')]" },
    ...[0, 1].map(() => ({ type: "Microsoft.Authorization/roleAssignments", name: "x", properties: { principalType: "ServicePrincipal", principalId: COMPILED_PRINCIPAL("workerIdentityName") } })),
    { type: "Microsoft.App/jobs", name: "[parameters('workerJobName')]", properties: { configuration: {
      secrets: [{ name: "web-risk-key", keyVaultUrl: "[format('{0}secrets/{1}', reference(resourceId('Microsoft.KeyVault/vaults', parameters('keyVaultName')), '2023-07-01').vaultUri, parameters('webRiskSecretName'))]" }] },
      template: { containers: [{ name: "url-worker", env: [
        { name: "CBC_WORKER_DATABASE_URL", value: "[format('postgres://cbc_worker@{0}:5432/{1}', parameters('databaseHost'), parameters('databaseName'))]" },
        { name: "CBC_WEB_RISK_API_KEY", secretRef: "web-risk-key" },
      ] }] } } },
  ],
});
const runW = (w, compiledTemplate = compiledWorker()) => checkWhatIf(p, w, { component: "worker", enabled: true, imageDigest: DIGEST, principalId: WORKER_PID, schemaEvidence: EVIDENCE, liveTarget: liveTargetFor(EVIDENCE, WORKER_PID), compiledTemplate, now: EV_NOW }).problems;
{
  check("R40 committed-shape compiled worker template passes the compiled check", checkCompiledWorkerJob(compiledWorker()).length === 0, checkCompiledWorkerJob(compiledWorker()).join("; "));
  check("R41 the real worker what-if shape is accepted with the compiled template", runW(realWorkerWhatIf()).length === 0, runW(realWorkerWhatIf()).join("; "));
  const without = run(realWorkerWhatIf(), "worker");
  check("R42 the real worker what-if shape is refused without the compiled template", without.length === 4 && without.every((m) => /compiled-template/.test(m)), without.join("; "));
  check("R43 the synthetic worker what-if still passes with the compiled template", runW(workerWhatIf()).length === 0, runW(workerWhatIf()).join("; "));
}
const wjob = (w) => w.changes[3].after.properties;
const cwork = (edit) => { const t = compiledWorker(); edit(t); return t; };
const cjob = (t) => t.resources.find((r) => r.type === "Microsoft.App/jobs").properties;
for (const [name, fn] of [
  ["R50 worker image expression with another digest", () => runW(mutate(realWorkerWhatIf, (w) => { wjob(w).template.containers[0].image = `[format('{0}/cbc-azure-worker@sha256:{1}', ${loginExpr}, '${"b".repeat(64)}')]`; }))],
  ["R51 worker image expression for the web repository", () => runW(mutate(realWorkerWhatIf, (w) => { wjob(w).template.containers[0].image = `[format('{0}/cbc-azure-web@sha256:{1}', ${loginExpr}, '${DIGEST}')]`; }))],
  ["R52 worker Key Vault URL to an OIDC secret", () => runW(mutate(realWorkerWhatIf, (w) => { wjob(w).configuration.secrets[0].keyVaultUrl = kvExpr(p.web.oidcClientKeySecretName); }))],
  ["R53 worker registry pull with the web identity", () => runW(mutate(realWorkerWhatIf, (w) => { wjob(w).configuration.registries[0].identity = ids.webIdentity; }))],
  ["R54 worker registry expression for another registry", () => runW(mutate(realWorkerWhatIf, (w) => { wjob(w).configuration.registries[0].server = `[reference('${ids.rg}/providers/Microsoft.ContainerRegistry/registries/crother001', '2023-07-01').loginServer]`; }))],
  ["R55 a masked secretRef on the worker database URL", () => runW(mutate(realWorkerWhatIf, (w) => { wjob(w).template.containers[0].env[0].secretRef = MASKED; }))],
  ["R56 worker principalType present but null", () => runW(mutate(realWorkerWhatIf, (w) => { w.changes[1].after.properties.principalType = null; }))],
  ["R57 compiled worker: the secret reads an OIDC parameter", () => runW(realWorkerWhatIf(), cwork((t) => { cjob(t).configuration.secrets[0].keyVaultUrl = cjob(t).configuration.secrets[0].keyVaultUrl.replace("webRiskSecretName", "oidcClientKeySecretName"); }))],
  ["R58 compiled worker: the key also feeds another variable", () => runW(realWorkerWhatIf(), cwork((t) => { cjob(t).template.containers[0].env.push({ name: "CBC_WORKER_DATABASE_PASSWORD_X", secretRef: "web-risk-key" }); }))],
  ["R59 compiled worker: principalType Group", () => runW(realWorkerWhatIf(), cwork((t) => { t.resources[1].properties.principalType = "Group"; }))],
  ["R60 compiled worker: a role bound to the web identity", () => runW(realWorkerWhatIf(), cwork((t) => { t.resources[2].properties.principalId = COMPILED_PRINCIPAL("webIdentityName"); }))],
  ["R61 compiled worker: secret renamed", () => runW(realWorkerWhatIf(), cwork((t) => { cjob(t).configuration.secrets[0].name = "other"; cjob(t).template.containers[0].env[1].secretRef = "other"; }))],
]) {
  let problems = [];
  let threw = null;
  try { problems = fn(); } catch (e) { threw = e; }
  check(name + " -> refused", threw === null && problems.length > 0, threw ? "test threw: " + threw.message : "");
}
const principalNegatives = [
  ["N46 web role assignment to another managed identity (literal name)", () => run(mutate(webWhatIf, (w) => setPrincipal(w, lit("id-cbc-other-cc-001"))))],
  ["N47 web role assignment to the legacy broad-vault identity", () => run(mutate(webWhatIf, (w) => setPrincipal(w, lit("id-cbc-web-cc-001"), 2)))],
  ["N48 web role assignment to the worker identity's parameter", () => run(mutate(webWhatIf, (w) => setPrincipal(w, COMPILED_PRINCIPAL("workerIdentityName"), 3)))],
  ["N49 worker role assignment bound to the web identity parameter (worker template declares webIdentityName too)", () => run(mutate(workerWhatIf, (w) => setPrincipal(w, COMPILED_PRINCIPAL("webIdentityName"))), "worker")],
  ["N50 arbitrary service-principal GUID with no supplied principal ID", () => run(mutate(webWhatIf, (w) => setPrincipal(w, "12345678-90ab-4cde-8f01-234567890abc")))],
  ["N51 service-principal GUID different from the supplied principal ID", () => run(mutate(webWhatIf, (w) => { for (let i = 1; i <= 4; i++) setPrincipal(w, WEB_PRINCIPAL, i); setPrincipal(w, "12345678-90ab-4cde-8f01-234567890abc", 4); }), "web", true, DIGEST, p, WEB_PRINCIPAL)],
  ["N52 lookalike expression wrapped in concat()", () => run(mutate(webWhatIf, (w) => setPrincipal(w, "[concat(reference(resourceId('Microsoft.ManagedIdentity/userAssignedIdentities', parameters('webIdentityName')), '2023-01-31').principalId, '')]")))],
  ["N53 lookalike expression with an extra resourceId segment", () => run(mutate(webWhatIf, (w) => setPrincipal(w, "[reference(resourceId('Microsoft.ManagedIdentity/userAssignedIdentities', parameters('webIdentityName'), 'x'), '2023-01-31').principalId]")))],
  ["N54 identity full resource ID of another identity", () => run(mutate(webWhatIf, (w) => setPrincipal(w, fullId("id-cbc-other-cc-001"))))],
  ["N55 full resource ID in another resource group with the same identity name", () => run(mutate(webWhatIf, (w) => setPrincipal(w, `[reference('/subscriptions/${p.subscriptionId}/resourceGroups/other-rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/${p.web.webIdentityName}', '2023-01-31').principalId]`)))],
  ["N56 missing principalId", () => run(mutate(webWhatIf, (w) => { delete w.changes[1].after.properties.principalId; }))],
  ["N57 principalType Group", () => run(mutate(webWhatIf, (w) => { w.changes[1].after.properties.principalType = "Group"; }))],
  ["N58 duplicate change for the same role-assignment resource ID", () => run(mutate(webWhatIf, (w) => { w.changes.push(structuredClone(w.changes[1])); }))],
  ["N59 duplicate change for the same app resource ID", () => run(mutate(webWhatIf, (w) => { w.changes.push({ resourceId: ids.webApp, changeType: "NoChange" }); }))],
  ["N60 supplied principal ID that is not a GUID", () => run(webWhatIf(), "web", true, DIGEST, p, "not-a-guid")],
  ["N61 valid expression followed by extra text", () => run(mutate(webWhatIf, (w) => setPrincipal(w, COMPILED_PRINCIPAL("webIdentityName") + "x")))],
  ["N62 valid expression preceded by extra text", () => run(mutate(webWhatIf, (w) => setPrincipal(w, "x" + COMPILED_PRINCIPAL("webIdentityName"))))],
];
for (const [name, fn] of principalNegatives) {
  let problems = [];
  let threw = null;
  try { problems = fn(); } catch (e) { threw = e; }
  // An exception is a broken test, never evidence of refusal.
  check(name + " -> refused", threw === null && problems.length > 0, threw ? "test threw: " + threw.message : "");
}

// ---------------------------------------------------------------- negatives (each must be refused)
const negatives = [
  ["N01 placeholder profile", () => checkWhatIf(placeholderProfile, webWhatIf(), { component: "web", enabled: true, imageDigest: DIGEST }).problems.filter((m) => m.includes("REQUIRED placeholders"))],
  ["N02 what-if status Failed", () => run(mutate(webWhatIf, (w) => { w.status = "Failed"; }))],
  ["N03 potential changes it could not evaluate", () => run(mutate(webWhatIf, (w) => { w.potentialChanges = [{ resourceId: ids.webApp }]; }))],
  ["N04 warning diagnostic", () => run(mutate(webWhatIf, (w) => { w.diagnostics.push({ level: "Warning", code: "X" }); }))],
  ["N05 Delete of the legacy staging app", () => run(mutate(webWhatIf, (w) => { w.changes.push({ resourceId: `${ids.rg}/providers/Microsoft.App/containerApps/ca-cbc-web-stg-cc-001`, changeType: "Delete" }); }))],
  ["N06 Modify of the existing Key Vault", () => run(mutate(webWhatIf, (w) => { w.changes.push({ resourceId: `${ids.rg}/providers/Microsoft.KeyVault/vaults/kv-cbc-prod-cc-001`, changeType: "Modify" }); }))],
  ["N07 Create of a protected existing name (legacy web identity)", () => run(mutate(webWhatIf, (w) => { w.changes.push({ resourceId: `${ids.rg}/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id-cbc-web-cc-001`, changeType: "Create" }); }))],
  ["N08 extra unexpected Create (second PostgreSQL server)", () => run(mutate(webWhatIf, (w) => { w.changes.push({ resourceId: `${ids.rg}/providers/Microsoft.DBforPostgreSQL/flexibleServers/pg-cbc-new`, changeType: "Create" }); }))],
  ["N09 change in another resource group", () => run(mutate(webWhatIf, (w) => { w.changes.push({ resourceId: `/subscriptions/${p.subscriptionId}/resourceGroups/other-rg/providers/Microsoft.App/containerApps/x`, changeType: "NoChange" }); }))],
  ["N10 missing web Container App Create", () => run(mutate(webWhatIf, (w) => { w.changes = w.changes.filter((c) => c.resourceId !== ids.webApp); }))],
  ["N11 vault-wide Key Vault role instead of per-secret", () => run(mutate(webWhatIf, (w) => { w.changes[2] = role(`${ids.rg}/providers/Microsoft.KeyVault/vaults/kv-cbc-prod-cc-001`, ROLE.kvSecretsUser, 1); }))],
  ["N12 Owner role on the registry", () => run(mutate(webWhatIf, (w) => { w.changes[1] = role(ids.registry, "8e3af657-a8ff-443c-a75c-2fe8c4bcb635", 0); }))],
  ["N13 role assignment at resource-group scope", () => run(mutate(webWhatIf, (w) => { w.changes.push(role(ids.rg, ROLE.acrPull, 2)); }))],
  ["N14 duplicate state-secret role, missing cert role", () => run(mutate(webWhatIf, (w) => { w.changes[4] = role(ids.secret(p.web.oidcStateSecretName), ROLE.kvSecretsUser, 3); }))],
  ["N15 mutable image tag", () => run(mutate(webWhatIf, (w) => { webApp(w).properties.template.containers[0].image = `${p.existing.registryName}.azurecr.io/cbc-azure-web:latest`; }))],
  ["N16 image digest differs from the approved build", () => run(webWhatIf(), "web", true, "b".repeat(64))],
  ["N17 legacy image repository", () => run(mutate(webWhatIf, (w) => { webApp(w).properties.template.containers[0].image = `${p.existing.registryName}.azurecr.io/cbc-web@sha256:${DIGEST}`; }))],
  ["N18 Supabase service-role key injected", () => run(mutate(webWhatIf, (w) => { webEnv(w).push({ name: "SUPABASE_SERVICE_ROLE_KEY", secretRef: "x" }); }))],
  ["N19 Web Risk key reaches the web app", () => run(mutate(webWhatIf, (w) => { webEnv(w).push({ name: "GOOGLE_WEB_RISK_API_KEY", secretRef: "x" }); }))],
  ["N20 database URL with a password", () => run(mutate(webWhatIf, (w) => { webEnv(w).find((e) => e.name === "CBC_DATABASE_URL").value = `postgres://cbc_app:pw@${p.database.host}:5432/${p.database.name}`; }))],
  ["N21 database URL as an admin role", () => run(mutate(webWhatIf, (w) => { webEnv(w).find((e) => e.name === "CBC_DATABASE_URL").value = `postgres://cbcpgadmin@${p.database.host}:5432/${p.database.name}`; }))],
  ["N22 password database auth", () => run(mutate(webWhatIf, (w) => { webEnv(w).find((e) => e.name === "CBC_DATABASE_AUTH").value = "password"; }))],
  ["N23 OIDC state keys inline instead of Key Vault", () => run(mutate(webWhatIf, (w) => { const e = webEnv(w).find((x) => x.name === "CBC_AZURE_OIDC_STATE_KEYS"); delete e.secretRef; e.value = "k1:abc"; }))],
  ["N24 secret with an inline value", () => run(mutate(webWhatIf, (w) => { webApp(w).properties.configuration.secrets[0].value = "inline"; }))],
  ["N25 secret pointing at another vault secret", () => run(mutate(webWhatIf, (w) => { webApp(w).properties.configuration.secrets[1].keyVaultUrl = kvUrl("cbc-shared-google-web-risk-api-key"); }))],
  ["N26 public origin differs from the Entra registration", () => run(mutate(webWhatIf, (w) => { webEnv(w).find((e) => e.name === "CBC_AZURE_PUBLIC_ORIGIN").value = "https://evil.example"; }))],
  ["N27 insecure ingress", () => run(mutate(webWhatIf, (w) => { webApp(w).properties.configuration.ingress.allowInsecure = true; }))],
  ["N28 always-on replica", () => run(mutate(webWhatIf, (w) => { webApp(w).properties.template.scale.minReplicas = 1; }))],
  ["N29 legacy identity also assigned to the web app", () => run(mutate(webWhatIf, (w) => { webApp(w).identity.userAssignedIdentities[`${ids.rg}/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id-cbc-web-cc-001`] = {}; }))],
  ["N30 registry pull with an admin password", () => run(mutate(webWhatIf, (w) => { webApp(w).properties.configuration.registries[0].passwordSecretRef = "acr-pw"; }))],
  ["N31 secret material in the what-if output", () => run(mutate(webWhatIf, (w) => { w.changes[0].after = { note: "-----BEGIN RSA PRIVATE KEY-----" }; }))],
  ["N32 worker with platform retries", () => run(mutate(workerWhatIf, (w) => { job(w).properties.configuration.replicaRetryLimit = 3; }), "worker")],
  ["N33 worker with ingress", () => run(mutate(workerWhatIf, (w) => { job(w).properties.configuration.ingress = { external: true }; }), "worker")],
  ["N34 worker connecting as cbc_app", () => run(mutate(workerWhatIf, (w) => { job(w).properties.template.containers[0].env[0].value = `postgres://cbc_app@${p.database.host}:5432/${p.database.name}`; }), "worker")],
  ["N35 worker on a different schedule from the profile", () => run(mutate(workerWhatIf, (w) => { job(w).properties.configuration.scheduleTriggerConfig.cronExpression = "*/15 * * * *"; }), "worker")],
  ["N36 worker Web Risk key inline", () => run(mutate(workerWhatIf, (w) => { const e = job(w).properties.template.containers[0].env[3]; delete e.secretRef; e.value = "AIza-not-real"; }), "worker")],
  ["N37 worker assigned the web identity", () => run(mutate(workerWhatIf, (w) => { job(w).identity.userAssignedIdentities = { [ids.webIdentity]: {} }; }), "worker")],
  ["N38 enabled without an approved digest", () => run(webWhatIf(), "web", true, null)],
];
for (const [name, fn] of negatives) {
  let problems = [];
  let threw = null;
  try { problems = fn(); } catch (e) { threw = e; }
  // An exception is a broken test, never evidence of refusal.
  check(name + " -> refused", threw === null && problems.length > 0, threw ? "test threw: " + threw.message : "");
}
// profile-level negatives
for (const [name, edit] of [
  ["N39 profile reuses the legacy web identity", (x) => { x.web.webIdentityName = "id-cbc-web-cc-001"; }],
  ["N40 profile web identity equals worker identity", (x) => { x.worker.workerIdentityName = x.web.webIdentityName; }],
  ["N41 profile with an always-on web replica", (x) => { x.web.minReplicas = 1; }],
  ["N42 profile containing a connection string with a password", (x) => { x.note = "postgres://cbc_app:secret@h/db"; }],
  ["N43 profile pointing the database at another server", (x) => { x.database.host = "other.postgres.database.azure.com"; }],
  ["N44 profile with a non-https public origin", (x) => { x.web.publicOrigin = "http://app.cbc.example"; }],
  ["N45 profile new app name colliding with the legacy app", (x) => { x.web.webAppName = "ca-cbc-web-stg-cc-001"; }],
  // Gate 021C: worker settings outside the template ranges, or a combination the worker itself would refuse.
  ["N46 profile schedule not a template choice (every 2 minutes)", (x) => { x.worker.scheduleCron = "*/2 * * * *"; }],
  ["N47 profile batch size above 3", (x) => { x.worker.workerBatchSize = 4; }],
  ["N48 profile batch size 0", (x) => { x.worker.workerBatchSize = 0; }],
  ["N49 profile concurrency above the batch size", (x) => { x.worker.workerBatchSize = 2; x.worker.workerConcurrency = 3; }],
  ["N50 profile per-scan work limit above 60 s", (x) => { x.worker.workerMaxWorkMs = 60001; }],
  ["N51 profile run that cannot finish inside the 120 s lease (3 sequential x 55 s)", (x) => { x.worker.workerConcurrency = 1; }],
  ["N52 profile without the batch size", (x) => { delete x.worker.workerBatchSize; }],
  ["N53 profile batch size as a string", (x) => { x.worker.workerBatchSize = "3"; }],
]) {
  const x = clone(p); edit(x);
  check(name + " -> refused", validateProfile(x, { requireComplete: true }).length > 0);
}

// ================================================================ Gate 008E private network
{
  const netSrc = read("infra/azure/hosting/azure-private-network.bicep");
  const netParams = new Set([...netSrc.matchAll(/^param (\w+)/gm)].map((m) => m[1]));
  const profNet = Object.keys(repoProfile.network).filter((k) => !k.startsWith("_"));
  check("E01 every profile network field is a parameter of azure-private-network.bicep", profNet.every((k) => netParams.has(k)), profNet.filter((k) => !netParams.has(k)).join(","));
  for (const k of ["vnetAddressPrefix", "appsSubnetPrefix", "endpointSubnetPrefix"]) {
    check(`E02 Bicep default ${k} equals the profile value`, netSrc.includes(`param ${k} string = '${repoProfile.network[k]}'`));
  }
  check("E03 network template literals match the guard (subnet names, DNS zone, groupId, delegation)",
    netSrc.includes("var appsSubnetName = 'snet-cbc-aca'") && netSrc.includes("var endpointSubnetName = 'snet-cbc-pe'") &&
    netSrc.includes("'privatelink.postgres.database.azure.com'") && netSrc.includes("'postgresqlServer'") && netSrc.includes("serviceName: 'Microsoft.App/environments'") &&
    netSrc.includes("param deployNetwork bool = false"));
  const compiled = JSON.parse(read("scripts/azure-data/fixtures/azure-private-network.compiled.json"));
  check("E04 committed compiled network template passes the compiled check", checkCompiledNetwork(compiled).length === 0, checkCompiledNetwork(compiled).join("; "));
  const cres = (t) => (Array.isArray(t.resources) ? t.resources : Object.values(t.resources));
  for (const [name, edit] of [
    ["E05 deployNetwork defaulting to true", (t) => { t.parameters.deployNetwork.defaultValue = true; }],
    ["E06 an unconditional resource", (t) => { delete cres(t).find((r) => r.type === "Microsoft.Network/virtualNetworks").condition; }],
    ["E07 an added AllowAllAzure firewall rule", (t) => { cres(t).push({ type: "Microsoft.DBforPostgreSQL/flexibleServers/firewallRules", name: "x/AllowAllAzureServicesAndResourcesWithinAzureIps", condition: "[parameters('deployNetwork')]", properties: { startIpAddress: "0.0.0.0", endIpAddress: "0.0.0.0" } }); }],
    ["E08 an added public IP", (t) => { cres(t).push({ type: "Microsoft.Network/publicIPAddresses", name: "pip", condition: "[parameters('deployNetwork')]" }); }],
    ["E09 a Dedicated workload profile", (t) => { cres(t).find((r) => r.type === "Microsoft.App/managedEnvironments").properties.workloadProfiles.push({ name: "D4", workloadProfileType: "D4" }); }],
    ["E10 an internal-only environment", (t) => { cres(t).find((r) => r.type === "Microsoft.App/managedEnvironments").properties.vnetConfiguration.internal = true; }],
    ["E11 a wrong endpoint groupId", (t) => { const pe = cres(t).find((r) => r.type === "Microsoft.Network/privateEndpoints"); pe.properties.privateLinkServiceConnections[0].properties.groupIds = ["sqlServer"]; }],
    // Same resource set, forbidden content only: proves these checks independently of the exact-set check.
    ["E13 a 0.0.0.0/0 default address space", (t) => { t.parameters.vnetAddressPrefix.defaultValue = "0.0.0.0/0"; }],
    ["E14 a NAT gateway attached to a subnet", (t) => { cres(t).find((r) => r.type === "Microsoft.Network/virtualNetworks").properties.subnets[0].properties.natGateway = { id: "[resourceId('Microsoft.Network/natGateways', 'nat')]" }; }],
  ]) {
    const t = structuredClone(compiled); edit(t);
    check(name + " -> refused by the compiled check", checkCompiledNetwork(t).length > 0);
  }
  check("E12 CIDR parser rejects host addresses and accepts network addresses",
    parseCidr("10.80.0.5/24") === null && parseCidr("10.80.0.0/24")?.bits === 24 && parseCidr("10.80.0.128/28")?.start === parseCidr("10.80.0.0/24").start + 128);
}
const netAfter = {
  vnet: () => ({ properties: { addressSpace: { addressPrefixes: [p.network.vnetAddressPrefix] }, subnets: [
    { name: "snet-cbc-aca", properties: { addressPrefix: p.network.appsSubnetPrefix, delegations: [{ name: "container-apps", properties: { serviceName: "Microsoft.App/environments" } }] } },
    { name: "snet-cbc-pe", properties: { addressPrefix: p.network.endpointSubnetPrefix } },
  ] } }),
  dnsZone: () => ({ location: "global" }),
  dnsLink: () => ({ location: "global", properties: { registrationEnabled: false, virtualNetwork: { id: ids.vnet } } }),
  endpoint: () => ({ properties: { subnet: { id: ids.endpointSubnet }, privateLinkServiceConnections: [{ name: "postgres", properties: { privateLinkServiceId: ids.postgres, groupIds: ["postgresqlServer"] } }] } }),
  endpointDns: () => ({ properties: { privateDnsZoneConfigs: [{ name: "postgres", properties: { privateDnsZoneId: ids.dnsZone } }] } }),
  environment: () => ({ properties: { vnetConfiguration: { infrastructureSubnetId: ids.appsSubnet, internal: false }, workloadProfiles: [{ name: "Consumption", workloadProfileType: "Consumption" }],
    zoneRedundant: false, appLogsConfiguration: { destination: "log-analytics", logAnalyticsConfiguration: { customerId: "[reference('log').customerId]", sharedKey: "[listKeys('log').primarySharedKey]" } } } }),
};
const netWhatIf = () => ({ status: "Succeeded", potentialChanges: [], diagnostics: [], changes: [
  { resourceId: ids.vnet, changeType: "Create", after: netAfter.vnet() },
  { resourceId: ids.dnsZone, changeType: "Create", after: netAfter.dnsZone() },
  { resourceId: ids.dnsLink, changeType: "Create", after: netAfter.dnsLink() },
  { resourceId: ids.endpoint, changeType: "Create", after: netAfter.endpoint() },
  { resourceId: ids.endpointDns, changeType: "Create", after: netAfter.endpointDns() },
  { resourceId: ids.newEnvironment, changeType: "Create", after: netAfter.environment() },
  { resourceId: ids.postgres, changeType: "Ignore" },
  { resourceId: ids.existingEnvironment, changeType: "Ignore" },
] });
const nrun = (w, enabled = true) => checkWhatIf(p, w, { component: "network", enabled }).problems;
const at = (w, id) => w.changes.find((c) => c.resourceId === id).after;
check("NW01 exact private-network what-if is accepted", nrun(netWhatIf()).length === 0, nrun(netWhatIf()).join("; "));
check("NW02 deployNetwork=false what-if with no changes is accepted", nrun({ status: "Succeeded", changes: [] }, false).length === 0);
const netNegatives = [
  ["NN01 AllowAllAzure firewall rule (0.0.0.0) on the existing server", () => nrun(mutate(netWhatIf, (w) => { w.changes.push({ resourceId: `${ids.postgres}/firewallRules/AllowAllAzureServicesAndResourcesWithinAzureIps`, changeType: "Create", after: { properties: { startIpAddress: "0.0.0.0", endIpAddress: "0.0.0.0" } } }); }))],
  ["NN02 Modify of the existing PostgreSQL server", () => nrun(mutate(netWhatIf, (w) => { w.changes.find((c) => c.resourceId === ids.postgres).changeType = "Modify"; }))],
  ["NN03 Modify of the existing Container Apps environment", () => nrun(mutate(netWhatIf, (w) => { w.changes.find((c) => c.resourceId === ids.existingEnvironment).changeType = "Modify"; }))],
  ["NN04 private endpoint to another server", () => nrun(mutate(netWhatIf, (w) => { at(w, ids.endpoint).properties.privateLinkServiceConnections[0].properties.privateLinkServiceId = `${ids.rg}/providers/Microsoft.DBforPostgreSQL/flexibleServers/pg-other`; }))],
  ["NN05 private endpoint with the wrong groupId", () => nrun(mutate(netWhatIf, (w) => { at(w, ids.endpoint).properties.privateLinkServiceConnections[0].properties.groupIds = ["sqlServer"]; }))],
  ["NN06 private endpoint placed in the Container Apps subnet", () => nrun(mutate(netWhatIf, (w) => { at(w, ids.endpoint).properties.subnet.id = ids.appsSubnet; }))],
  ["NN07 manual (unapproved) private link connection", () => nrun(mutate(netWhatIf, (w) => { at(w, ids.endpoint).properties.manualPrivateLinkServiceConnections = [{}]; }))],
  ["NN08 Dedicated workload profile (management charge)", () => nrun(mutate(netWhatIf, (w) => { at(w, ids.newEnvironment).properties.workloadProfiles.push({ name: "D4", workloadProfileType: "D4" }); }))],
  ["NN09 internal-only environment (website unreachable)", () => nrun(mutate(netWhatIf, (w) => { at(w, ids.newEnvironment).properties.vnetConfiguration.internal = true; }))],
  ["NN10 environment in the endpoint subnet", () => nrun(mutate(netWhatIf, (w) => { at(w, ids.newEnvironment).properties.vnetConfiguration.infrastructureSubnetId = ids.endpointSubnet; }))],
  ["NN11 zone-redundant environment (unapproved cost)", () => nrun(mutate(netWhatIf, (w) => { at(w, ids.newEnvironment).properties.zoneRedundant = true; }))],
  ["NN12 virtual network peering", () => nrun(mutate(netWhatIf, (w) => { at(w, ids.vnet).properties.virtualNetworkPeerings = [{ name: "to-elsewhere" }]; }))],
  ["NN13 Container Apps subnet without delegation", () => nrun(mutate(netWhatIf, (w) => { at(w, ids.vnet).properties.subnets[0].properties.delegations = []; }))],
  ["NN14 extra subnet", () => nrun(mutate(netWhatIf, (w) => { at(w, ids.vnet).properties.subnets.push({ name: "snet-extra", properties: { addressPrefix: "10.80.0.160/28" } }); }))],
  ["NN15 different address space", () => nrun(mutate(netWhatIf, (w) => { at(w, ids.vnet).properties.addressSpace.addressPrefixes = ["10.0.0.0/16"]; }))],
  ["NN16 NAT gateway attached to a subnet", () => nrun(mutate(netWhatIf, (w) => { at(w, ids.vnet).properties.subnets[0].properties.natGateway = { id: "nat" }; }))],
  ["NN17 DDoS protection plan", () => nrun(mutate(netWhatIf, (w) => { at(w, ids.vnet).properties.enableDdosProtection = true; }))],
  ["NN18 DNS zone linked to another network", () => nrun(mutate(netWhatIf, (w) => { at(w, ids.dnsLink).properties.virtualNetwork.id = `${ids.rg}/providers/Microsoft.Network/virtualNetworks/other`; }))],
  ["NN19 DNS auto-registration enabled", () => nrun(mutate(netWhatIf, (w) => { at(w, ids.dnsLink).properties.registrationEnabled = true; }))],
  ["NN20 endpoint registered in another DNS zone", () => nrun(mutate(netWhatIf, (w) => { at(w, ids.endpointDns).properties.privateDnsZoneConfigs[0].properties.privateDnsZoneId = `${ids.rg}/providers/Microsoft.Network/privateDnsZones/privatelink.database.windows.net`; }))],
  ["NN21 public IP created", () => nrun(mutate(netWhatIf, (w) => { w.changes.push({ resourceId: `${ids.rg}/providers/Microsoft.Network/publicIPAddresses/pip-cbc`, changeType: "Create" }); }))],
  ["NN22 duplicate virtual network change", () => nrun(mutate(netWhatIf, (w) => { w.changes.push(structuredClone(w.changes[0])); }))],
  ["NN23 missing private endpoint", () => nrun(mutate(netWhatIf, (w) => { w.changes = w.changes.filter((c) => c.resourceId !== ids.endpoint); }))],
  ["NN24 disabled network that still creates something", () => nrun({ status: "Succeeded", changes: [{ resourceId: ids.vnet, changeType: "Create", after: netAfter.vnet() }] }, false)],
  ["NN25 workspace key in clear in the what-if", () => nrun(mutate(netWhatIf, (w) => { at(w, ids.newEnvironment).properties.appLogsConfiguration.logAnalyticsConfiguration.sharedKey = "c2VjcmV0LWtleS12YWx1ZQ=="; }))],
  ["NN26 web app deployed into the EXISTING environment", () => run(mutate(webWhatIf, (w) => { webApp(w).properties.managedEnvironmentId = ids.existingEnvironment; }))],
  ["NN27a worker daily provider cap above the profile", () => run(mutate(workerWhatIf, (w) => { const e = job(w).properties.template.containers[0].env.find((x) => x.name === "CBC_WORKER_PROVIDER_DAILY_CAP"); e.value = "300"; }), "worker")],
  ["NN27b worker monthly provider cap above the profile", () => run(mutate(workerWhatIf, (w) => { const e = job(w).properties.template.containers[0].env.find((x) => x.name === "CBC_WORKER_PROVIDER_MONTHLY_CAP"); e.value = "5000"; }), "worker")],
  ["NN27c worker provider cap variables absent (defaults would apply)", () => run(mutate(workerWhatIf, (w) => { const c = job(w).properties.template.containers[0]; c.env = c.env.filter((x) => !x.name.startsWith("CBC_WORKER_PROVIDER_")); }), "worker")],
  ["NN27d worker schedule drift from the profile", () => run(mutate(workerWhatIf, (w) => { job(w).properties.configuration.scheduleTriggerConfig.cronExpression = "*/15 * * * *"; }), "worker")],
  // Gate 008F ordering, idempotency, least privilege
  ["NI01 job deployment that would CREATE the worker identity (DB mapping could not have happened first)", () => run(mutate(workerWhatIf, (w) => { w.changes[0].changeType = "Create"; }), "worker")],
  ["NI02 job deployment with no entry for the worker identity", () => run(mutate(workerWhatIf, (w) => { w.changes.shift(); }), "worker")],
  ["NI03 job deployment that would MODIFY the worker identity", () => run(mutate(workerWhatIf, (w) => { w.changes[0].changeType = "Modify"; }), "worker")],
  ["NI04 identity-only stage that also creates the scheduled job", () => run(mutate(identityWhatIf, (w) => { w.changes.push({ resourceId: ids.workerJob, changeType: "Create", after: workerAfter() }); }), "worker-identity", true, undefined)],
  ["NI05 identity-only stage that also grants registry access", () => run(mutate(identityWhatIf, (w) => { w.changes.push(wrole(ids.registry, ROLE.acrPull, 0)); }), "worker-identity", true, undefined)],
  ["NI06 identity-only stage that also grants Key Vault access", () => run(mutate(identityWhatIf, (w) => { w.changes.push(wrole(ids.secret(p.worker.webRiskSecretName), ROLE.kvSecretsUser, 1)); }), "worker-identity", true, undefined)],
  ["NI07 identity-only stage that creates the WEB identity instead", () => run(mutate(identityWhatIf, (w) => { w.changes[0].resourceId = ids.webIdentity; }), "worker-identity", true, undefined)],
  ["NI08 identity-only stage that modifies the worker identity", () => run(identityWhatIf("Modify"), "worker-identity", true, undefined)],
  ["NI09 identity-only stage that deletes the worker identity", () => run(identityWhatIf("Delete"), "worker-identity", true, undefined)],
  ["NI10 identity-only stage with an extra unrelated Create", () => run(mutate(identityWhatIf, (w) => { w.changes.push({ resourceId: ids.postgres + "/databases/x", changeType: "Create" }); }), "worker-identity", true, undefined)],
  ["NI11 identity-only stage with an empty change list while enabled", () => run({ status: "Succeeded", changes: [] }, "worker-identity", true, undefined)],
  ["NI12 identity-only stage disabled but would still create the identity", () => run(identityWhatIf(), "worker-identity", false, undefined)],
  ["NI13 identity stage placed outside the resource group", () => run(mutate(identityWhatIf, (w) => { w.changes[0].resourceId = "/subscriptions/" + p.subscriptionId + "/resourceGroups/other-rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/" + p.worker.workerIdentityName; }), "worker-identity", true, undefined)],
  ["NE01 worker job without any schema evidence", () => run(workerWhatIf(), "worker", true, DIGEST, p, undefined, null)],
  ["NE02 worker job with evidence for another database", () => { const r = evidenceRecord(); r.database = "cbc_prod"; const b = Buffer.from(JSON.stringify(r)); return run(mutate(workerWhatIf, (w) => { job(w).tags.schemaEvidenceSha256 = createHash("sha256").update(b).digest("hex"); }), "worker", true, DIGEST, p, undefined, b); }],
  ["NE03 worker job with stale evidence", () => { const r = evidenceRecord(); r.checkedAtUtc = "2026-11-29T00:00:00Z"; const b = Buffer.from(JSON.stringify(r)); return run(mutate(workerWhatIf, (w) => { job(w).tags.schemaEvidenceSha256 = createHash("sha256").update(b).digest("hex"); }), "worker", true, DIGEST, p, undefined, b); }],
  ["NE04 worker job whose tag does not match the evidence file hash", () => run(mutate(workerWhatIf, (w) => { job(w).tags.schemaEvidenceSha256 = "0".repeat(64); }), "worker")],
  ["NE05 worker job with no evidence tag", () => run(mutate(workerWhatIf, (w) => { delete job(w).tags.schemaEvidenceSha256; }), "worker")],
  ["NE06 worker job with evidence from a database lacking migration 011", () => { const r = evidenceRecord(); delete r.functions[Object.keys(r.functions).find((k) => k.startsWith("app_provider_budget_reserve"))]; const b = Buffer.from(JSON.stringify(r)); return run(mutate(workerWhatIf, (w) => { job(w).tags.schemaEvidenceSha256 = createHash("sha256").update(b).digest("hex"); }), "worker", true, DIGEST, p, undefined, b); }],
  ["NE07 worker job with evidence that is the DO-block notice text only", () => { const b = Buffer.from("migration 011 prerequisite satisfied"); return run(mutate(workerWhatIf, (w) => { job(w).tags.schemaEvidenceSha256 = createHash("sha256").update(b).digest("hex"); }), "worker", true, DIGEST, p, undefined, b); }],
  ["LT01 worker stage without live-target evidence", () => checkWhatIf(p, workerWhatIf(), { component: "worker", enabled: true, imageDigest: DIGEST, principalId: WORKER_PID, schemaEvidence: EVIDENCE, now: EV_NOW }).problems],
  ["LT02 worker stage without --principal-id", () => checkWhatIf(p, workerWhatIf(), { component: "worker", enabled: true, imageDigest: DIGEST, schemaEvidence: EVIDENCE, liveTarget: liveTargetFor(EVIDENCE), now: EV_NOW }).problems],
  ["LT03 evidence for a look-alike server", () => runLT((r) => { r.server.resourceId = r.server.resourceId.replace(p.existing.postgresServerName, "pg-lookalike-001"); })],
  ["LT04 evidence FQDN differs from the profile", () => runLT((r) => { r.server.fqdn = "pg-lookalike-001.postgres.database.azure.com"; })],
  ["LT05 cbc_worker mapped to another principal", () => runLT((r) => { r.mapping.worker.objectIds = [WEB_PID]; })],
  ["LT06 cbc_worker mapped to two principals", () => runLT((r) => { r.mapping.worker.objectIds = [WORKER_PID, WEB_PID]; })],
  ["LT07 cbc_app mapped to the worker principal", () => runLT((r) => { r.mapping.web.objectIds = [WORKER_PID]; })],
  ["LT08 identity principal differs from --principal-id", () => runLT((r) => { r.identities.worker.principalId = "99999999-9999-4999-8999-999999999999"; r.mapping.worker.objectIds = ["99999999-9999-4999-8999-999999999999"]; })],
  ["LT09 firewall rule added", () => runLT((r) => { r.server.firewallRules.push({ name: "AllowAllAzureServicesAndResourcesWithinAzureIps", startIpAddress: "0.0.0.0", endIpAddress: "0.0.0.0" }); })],
  ["LT10 firewall rule widened beyond /24", () => runLT((r) => { r.server.firewallRules[0].startIpAddress = "203.0.0.0"; r.server.firewallRules[0].endIpAddress = "203.0.255.255"; })],
  ["LT11 Entra auth not enabled", () => runLT((r) => { r.server.activeDirectoryAuth = "Disabled"; })],
  ["LT12 connection without verify-full", () => runLT((r) => { r.connection.sslmode = "require"; })],
  ["LT13 database isolation: worker can create in cbc_prod", () => runLT((r) => { r.database.isolation.workerCreateOnProd = true; })],
  ["LT14 database isolation: runtime role owns objects", () => runLT((r) => { r.database.isolation.appOwnedObjects = 3; })],
  ["LT15 cbc_prod absent (wrong server)", () => runLT((r) => { r.database.isolation.prodExists = false; })],
  ["LT16 evidence bound to a different schema evidence file", () => runLT((r) => { r.schemaEvidenceSha256 = "0".repeat(64); })],
  ["LT17 live-target evidence stale", () => runLT((r) => { r.collectedUtc = "2026-11-29T00:00:00Z"; })],
  ["LT18 live-target evidence carries a token", () => runLT((r) => { r.note = "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9abcdefghij"; })],
  ["NI14 job deployment with an identity entry reported as lower-case nochange", () => run(mutate(workerWhatIf, (w) => { w.changes[0].changeType = "nochange"; }), "worker")],
  ["NI15 identity-only stage with a duplicate identity entry", () => run(mutate(identityWhatIf, (w) => { w.changes.push({ resourceId: ids.workerIdentity.toUpperCase(), changeType: "NoChange" }); }), "worker-identity", true, undefined)],
  ["NI16 identity-only stage with lower-case create", () => run(identityWhatIf("create"), "worker-identity", true, undefined)],
  ["NN27 worker job deployed into the EXISTING environment", () => run(mutate(workerWhatIf, (w) => { job(w).properties.environmentId = ids.existingEnvironment; }), "worker")],
  // Lead review (Gate 008E): the production database and the existing firewall rule must be untouchable.
  ["NN28 Delete of the production database cbc_prod", () => nrun(mutate(netWhatIf, (w) => { w.changes.push({ resourceId: `${ids.postgres}/databases/cbc_prod`, changeType: "Delete" }); }))],
  ["NN29 Modify of the existing firewall rule admin-current-ip", () => nrun(mutate(netWhatIf, (w) => { w.changes.push({ resourceId: `${ids.postgres}/firewallRules/admin-current-ip`, changeType: "Modify", after: { properties: { startIpAddress: "0.0.0.0", endIpAddress: "255.255.255.255" } } }); }))],
  ["NN30 server public access changed (publicNetworkAccess Disabled) inside the network deployment", () => nrun(mutate(netWhatIf, (w) => { const c = w.changes.find((x) => x.resourceId === ids.postgres); c.changeType = "Modify"; c.after = { properties: { network: { publicNetworkAccess: "Disabled" } } }; }))],
];
for (const [name, fn] of netNegatives) {
  let problems = [];
  let threw = null;
  try { problems = fn(); } catch (e) { threw = e; }
  check(name + " -> refused", threw === null && problems.length > 0, threw ? "test threw: " + threw.message : "");
}
for (const [name, edit] of [
  ["NP01 network environment equal to the existing environment", (x) => { x.network.environmentName = x.existing.environmentName; }],
  ["NP02 Container Apps subnet smaller than /27", (x) => { x.network.appsSubnetPrefix = "10.80.0.0/28"; }],
  ["NP03 overlapping subnets", (x) => { x.network.endpointSubnetPrefix = "10.80.0.64/28"; }],
  ["NP04 subnet outside the virtual network", (x) => { x.network.endpointSubnetPrefix = "10.81.0.0/28"; }],
  ["NP05 public (non-RFC 1918) address space", (x) => { x.network.vnetAddressPrefix = "20.80.0.0/24"; x.network.appsSubnetPrefix = "20.80.0.0/25"; x.network.endpointSubnetPrefix = "20.80.0.128/28"; }],
  ["NP06 host address instead of a network address", (x) => { x.network.vnetAddressPrefix = "10.80.0.5/24"; }],
  ["NP07 missing network section", (x) => { delete x.network; }],
  ["NP08 invalid endpoint name", (x) => { x.network.privateEndpointName = "PE CBC"; }],
]) {
  const x = clone(p); edit(x);
  check(name + " -> refused", validateProfile(x, { requireComplete: true }).length > 0);
}

{ // R6 ordering: publicOrigin and OIDC values do not exist until after the network stage, so only web and worker need a complete profile.
  const early = clone(p); early.web.publicOrigin = "REQUIRED:later"; early.web.oidcIssuer = "REQUIRED:later"; early.web.oidcClientId = "REQUIRED:later";
  const netOk = checkWhatIf(early, netWhatIf(), { component: "network", enabled: true, now: EV_NOW }).problems;
  check("W10 network stage is accepted while publicOrigin and OIDC values are still placeholders", netOk.length === 0, netOk.join("; "));
  check("W11 identity-only stage is accepted while those placeholders remain", checkWhatIf(early, identityWhatIf(), { component: "worker-identity", enabled: true, now: EV_NOW }).problems.length === 0);
  check("W12 web stage is still refused while placeholders remain", checkWhatIf(early, webWhatIf(), { component: "web", enabled: true, imageDigest: DIGEST, now: EV_NOW }).problems.length > 0);
  check("W13 worker stage is still refused while placeholders remain", checkWhatIf(early, workerWhatIf(), { component: "worker", enabled: true, imageDigest: DIGEST, schemaEvidence: EVIDENCE, liveTarget: liveTargetFor(EVIDENCE), principalId: WORKER_PID, now: EV_NOW }).problems.length > 0);
  const noIds = clone(early); noIds.subscriptionId = "REQUIRED:x";
  check("W14 network stage is refused without a subscription ID", checkWhatIf(noIds, netWhatIf(), { component: "network", enabled: true, now: EV_NOW }).problems.length > 0);
}
{ // Windows / spaced paths: the CLI must not be a silent no-op (found in final review)
  const { mkdtempSync, mkdirSync, copyFileSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os"); const { join } = await import("node:path"); const { spawnSync } = await import("node:child_process");
  const base = mkdtempSync(join(tmpdir(), "cbc wi ")); const d = join(base, "a b"); mkdirSync(d);
  for (const f of ["check-cleanstart-whatif.mjs", "check-schema-evidence.mjs", "check-live-target-evidence.mjs", "schema-011-expected.json"]) copyFileSync(new URL("./" + f, import.meta.url), join(d, f));
  const prof = join(base, "profile.json"), wi = join(base, "wi.json");
  writeFileSync(prof, JSON.stringify(repoProfile)); writeFileSync(wi, JSON.stringify({ status: "Succeeded", changes: [] }));
  const r = spawnSync(process.execPath, [join(d, "check-cleanstart-whatif.mjs"), "--profile", prof, "--component", "worker", "--enabled", "true", "--whatif", wi], { encoding: "utf8" });
  check("W15 what-if CLI from a spaced path refuses an incomplete worker request with exit 1", r.status === 1 && /REFUSE/.test(r.stderr), `status=${r.status} ${r.stderr.slice(0, 200)}`);
}

// ---------------------------------------------------------------- Gate 020F: web cutover (S9 runbook gap G1)
{
  const cp = clone(p);
  cp.cutover = { customDomainName: "checkbeforeclick.com", publicOrigin: "https://checkbeforeclick.com", customDomainCertificateName: "", minReplicas: 1 };
  check("C01 committed profile has a valid cutover section", validateProfile(repoProfile, { requireComplete: true }).length === 0 && repoProfile.cutover?.publicOrigin === "https://checkbeforeclick.com");
  const NEW = "b".repeat(64);
  const certId = (n) => `${ids.newEnvironment}/managedCertificates/${n}`;
  const cutAfter = (certName = "") => {
    const a = webAfter();
    a.properties.template.containers[0].image = `${p.existing.registryName}.azurecr.io/cbc-azure-web@sha256:${NEW}`;
    a.properties.template.containers[0].env.find((e) => e.name === "CBC_AZURE_PUBLIC_ORIGIN").value = cp.cutover.publicOrigin;
    a.properties.template.containers[0].env.find((e) => e.name === "AZURE_CLIENT_ID").value = "12345678-1234-4234-8234-123456789012";
    a.properties.template.scale.minReplicas = cp.cutover.minReplicas;
    a.properties.configuration.ingress.customDomains = certName
      ? [{ name: cp.cutover.customDomainName, bindingType: "SniEnabled", certificateId: certId(certName) }]
      : [{ name: cp.cutover.customDomainName, bindingType: "Disabled" }];
    return a;
  };
  const originIndex = webAfter().properties.template.containers[0].env.findIndex((e) => e.name === "CBC_AZURE_PUBLIC_ORIGIN");
  const cutDelta = () => [
    { path: "properties.configuration.ingress.customDomains", propertyChangeType: "Create", after: [{ name: "checkbeforeclick.com", bindingType: "Disabled" }] },
    { path: "properties.template.containers", propertyChangeType: "Array", children: [{ path: "0", propertyChangeType: "Modify", children: [
      { path: "image", propertyChangeType: "Modify" },
      { path: "env", propertyChangeType: "Array", children: [{ path: String(originIndex), propertyChangeType: "Modify", children: [{ path: "value", propertyChangeType: "Modify" }] }] },
    ] }] },
    { path: "properties.template.scale.minReplicas", propertyChangeType: "Modify", before: 0, after: 1 },
    { path: "properties.latestRevisionName", propertyChangeType: "NoEffect" },
  ];
  const cutWhatIf = (certName = "", before = webAfter()) => ({
    status: "Succeeded", error: null, potentialChanges: [], diagnostics: [],
    changes: [
      { resourceId: ids.webIdentity, changeType: "NoChange" },
      ...GUIDS.map((g) => ({ resourceId: `${ids.registry}/providers/Microsoft.Authorization/roleAssignments/${g}`, changeType: "NoChange" })),
      { resourceId: ids.webApp, changeType: "Modify", before, after: cutAfter(certName), delta: cutDelta() },
      { resourceId: `${ids.rg}/providers/Microsoft.App/containerApps/ca-cbc-web-stg-cc-001`, changeType: "Ignore" },
    ],
  });
  const crun = (w, prof = cp, opts = {}) => checkWhatIf(prof, w, { component: "web-cutover", enabled: true, imageDigest: NEW, now: EV_NOW, ...opts }).problems;
  const ok = crun(cutWhatIf());
  check("C02 cutover what-if (Disabled binding, new origin, minReplicas 1, new digest) is accepted", ok.length === 0, ok.join("; "));
  const withCert = clone(cp); withCert.cutover.customDomainCertificateName = "mc-cae-cbc-azweb-c-checkbeforeclick-1234";
  const ok2 = crun(mutate(() => cutWhatIf(withCert.cutover.customDomainCertificateName, cutAfter("")), (w) => {
    w.changes[5].delta = [{ path: "properties.configuration.ingress.customDomains", propertyChangeType: "Array", children: [{ path: "0", propertyChangeType: "Modify", children: [{ path: "bindingType", propertyChangeType: "Modify" }, { path: "certificateId", propertyChangeType: "Create" }] }] }];
  }), withCert);
  check("C03 later redeploy that restates the SniEnabled binding is accepted", ok2.length === 0, ok2.join("; "));
  const web = (w) => w.changes.find((c) => c.resourceId === ids.webApp);
  const negatives = [
    ["C10 the web app is created instead of modified", (w) => { web(w).changeType = "Create"; }],
    ["C11 the web app is deleted", (w) => { web(w).changeType = "Delete"; delete web(w).after; }],
    ["C12 a new role assignment rides along", (w) => { w.changes.push(role(ids.registry, ROLE.acrPull, 0)); w.changes[1].resourceId += "x"; }],
    ["C13 the web identity is modified", (w) => { w.changes[0].changeType = "Modify"; }],
    ["C14 the web identity is missing", (w) => { w.changes.shift(); }],
    ["C15 another resource is modified", (w) => { w.changes.push({ resourceId: `${ids.rg}/providers/Microsoft.App/containerApps/ca-cbc-web-stg-cc-001x`, changeType: "Modify" }); }],
    ["C16 origin is not the cutover origin", (w) => { web(w).after.properties.template.containers[0].env.find((e) => e.name === "CBC_AZURE_PUBLIC_ORIGIN").value = "https://evil.example"; }],
    ["C17 minReplicas differs from the profile", (w) => { web(w).after.properties.template.scale.minReplicas = 0; }],
    ["C18 image is not the approved digest", (w) => { web(w).after.properties.template.containers[0].image = `${p.existing.registryName}.azurecr.io/cbc-azure-web@sha256:${"c".repeat(64)}`; }],
    ["C19 a second custom domain", (w) => { web(w).after.properties.configuration.ingress.customDomains.push({ name: "www.checkbeforeclick.com", bindingType: "Disabled" }); }],
    ["C20 wrong hostname", (w) => { web(w).after.properties.configuration.ingress.customDomains[0].name = "checkbeforeclick.co"; }],
    ["C21 SniEnabled without a certificate name in the profile", (w) => { Object.assign(web(w).after.properties.configuration.ingress.customDomains[0], { bindingType: "SniEnabled", certificateId: certId("x") }); }],
    ["C22 delta changes an environment variable other than the origin", (w) => { web(w).delta[1].children[0].children[1].children[0].path = "3"; }],
    ["C23 delta changes the identity block", (w) => { web(w).delta.push({ path: "identity.userAssignedIdentities", propertyChangeType: "Modify" }); }],
    ["C24 delta changes ingress.allowInsecure", (w) => { web(w).delta.push({ path: "properties.configuration.ingress.allowInsecure", propertyChangeType: "Modify" }); }],
    ["C25 delta deletes the custom domain binding", (w) => { web(w).delta[0].propertyChangeType = "Delete"; }],
    ["C26 delta changes the secrets", (w) => { web(w).delta.push({ path: "properties.configuration.secrets", propertyChangeType: "Modify" }); }],
    ["C27 delta replaces the whole container", (w) => { web(w).delta[1] = { path: "properties.template.containers", propertyChangeType: "Modify" }; }],
    ["C28 no delta at all", (w) => { delete web(w).delta; }],
    ["C29 web app moved to the existing environment", (w) => { web(w).after.properties.managedEnvironmentId = ids.existingEnvironment; }],
    ["C30 insecure ingress", (w) => { web(w).after.properties.configuration.ingress.allowInsecure = true; }],
    ["C31 what-if not succeeded", (w) => { w.status = "Failed"; }],
    ["C32 duplicate entry for the web app", (w) => { w.changes.push(clone(web(w))); }],
    ["C33 change outside the resource group", (w) => { w.changes.push({ resourceId: "/subscriptions/x/resourceGroups/other/providers/Microsoft.App/containerApps/a", changeType: "NoChange" }); }],
  ];
  for (const [name, edit] of negatives) {
    let problems = [], threw = null;
    try { problems = crun(mutate(cutWhatIf, edit)); } catch (e) { threw = e; }
    check(name + " -> refused", threw === null && problems.length > 0, threw ? "test threw: " + threw.message : "");
  }
  check("C40 refused without an image digest", crun(cutWhatIf(), cp, { imageDigest: undefined }).length > 0);
  check("C41 refused with --enabled false", crun(cutWhatIf(), cp, { enabled: false }).length > 0);
  { const noCut = clone(cp); delete noCut.cutover; check("C42 refused when the profile has no cutover section", crun(cutWhatIf(), noCut).length > 0); }
  check("C43 refused with a principal ID that is not a GUID", crun(cutWhatIf(), cp, { principalId: "x" }).length > 0);
  check("C44 the plain web component still refuses the cutover Modify", checkWhatIf(cp, cutWhatIf(), { component: "web", enabled: true, imageDigest: NEW, now: EV_NOW }).problems.length > 0);
  for (const [name, edit] of [
    ["C50 origin not https://<hostname>", (c) => { c.publicOrigin = "https://www.checkbeforeclick.com"; }],
    ["C51 hostname is the default Azure domain", (c) => { c.customDomainName = "ca-cbc-azweb-cc-001.jollyforest-b640f652.canadacentral.azurecontainerapps.io"; c.publicOrigin = "https://" + c.customDomainName; }],
    ["C52 minReplicas 2", (c) => { c.minReplicas = 2; }],
    ["C53 unknown cutover field", (c) => { c.maxReplicas = 3; }],
    ["C54 upper-case hostname", (c) => { c.customDomainName = "CheckBeforeClick.com"; c.publicOrigin = "https://CheckBeforeClick.com"; }],
  ]) {
    const x = clone(cp); edit(x.cutover);
    check(name + " -> refused", validateProfile(x, { requireComplete: true }).length > 0);
  }
}
// ---------------------------------------------------------------- Gate 020L: a later cutover deploy keeps the certificate binding
{
  const cp = clone(p);
  cp.cutover = { customDomainName: "checkbeforeclick.com", publicOrigin: "https://checkbeforeclick.com", customDomainCertificateName: "", minReplicas: 1 };
  const NEW = "b".repeat(64);
  const CERT = "mc-cae-cbc-azweb-c-checkbeforeclick-1234";
  const certId = (n) => `${ids.newEnvironment}/managedCertificates/${n}`;
  const state = (binding) => {
    const a = webAfter();
    a.properties.template.containers[0].image = `${p.existing.registryName}.azurecr.io/cbc-azure-web@sha256:${NEW}`;
    a.properties.template.containers[0].env.find((e) => e.name === "CBC_AZURE_PUBLIC_ORIGIN").value = cp.cutover.publicOrigin;
    a.properties.template.scale.minReplicas = 1;
    a.properties.configuration.ingress.customDomains = binding === undefined ? undefined : [binding];
    return a;
  };
  const sni = (n = CERT) => ({ name: "checkbeforeclick.com", bindingType: "SniEnabled", certificateId: certId(n) });
  const dis = { name: "checkbeforeclick.com", bindingType: "Disabled" };
  const imageDelta = () => [{ path: "properties.template.containers", propertyChangeType: "Array", children: [{ path: "0", propertyChangeType: "Modify", children: [{ path: "image", propertyChangeType: "Modify" }] }] }];
  const redeploy = (before, after, delta = imageDelta()) => ({
    status: "Succeeded", error: null, potentialChanges: [], diagnostics: [],
    changes: [
      { resourceId: ids.webIdentity, changeType: "NoChange" },
      ...GUIDS.map((g) => ({ resourceId: `${ids.registry}/providers/Microsoft.Authorization/roleAssignments/${g}`, changeType: "NoChange" })),
      { resourceId: ids.webApp, changeType: "Modify", before, after, delta },
    ],
  });
  const withCert = clone(cp); withCert.cutover.customDomainCertificateName = CERT;
  const lrun = (w, prof) => checkWhatIf(prof, w, { component: "web-cutover", enabled: true, imageDigest: NEW, now: EV_NOW }).problems;
  const has = (probs, re) => probs.some((x) => re.test(x));

  const ok1 = lrun(redeploy(state(sni()), state(sni())), withCert);
  check("L01 a later image-only redeploy with the certificate named keeps the SniEnabled binding and is accepted", ok1.length === 0, ok1.join("; "));
  const ok2 = lrun(redeploy(state(dis), state(dis)), cp);
  check("L02 a redeploy while the binding is still Disabled, with no certificate named, is accepted", ok2.length === 0, ok2.join("; "));
  const l03 = lrun(redeploy(state(sni()), state(dis), [{ path: "properties.configuration.ingress.customDomains", propertyChangeType: "Array", children: [{ path: "0", propertyChangeType: "Modify", children: [{ path: "bindingType", propertyChangeType: "Modify" }] }] }]), cp);
  check("L03 live SniEnabled binding and no certificate in the profile -> refused, naming the certificate to set", has(l03, /set cutover\.customDomainCertificateName to it/) && l03.some((x) => x.includes(CERT)), l03.join("; "));
  const l04 = lrun(redeploy(state(sni()), state(sni("mc-other"))), { ...clone(cp), cutover: { ...cp.cutover, customDomainCertificateName: "mc-other" } });
  check("L04 a profile that names a different certificate than the live one -> refused", has(l04, /would switch the certificate/), l04.join("; "));
  const l05 = lrun(mutate(() => redeploy(state(sni()), state(sni())), (w) => { delete w.changes[5].before; }), withCert);
  check("L05 no before state on the Modify -> refused (fail closed)", has(l05, /no before state/), l05.join("; "));
  const l06 = lrun(mutate(() => redeploy(state(sni()), state(sni())), (w) => { w.changes[5].before.properties.configuration.ingress.customDomains.push({ name: "www.checkbeforeclick.com", bindingType: "Disabled" }); }), withCert);
  check("L06 a live binding for another hostname that the deployment would remove -> refused", has(l06, /binding for www\.checkbeforeclick\.com/), l06.join("; "));
  const l07 = lrun(mutate(() => redeploy(state(sni()), state(sni())), (w) => { w.changes[5].before.properties.configuration.ingress.customDomains = "x"; }), withCert);
  check("L07 an unreadable live binding list -> refused", has(l07, /cannot be read/), l07.join("; "));
  const l08 = lrun(redeploy(state(sni()), state(sni())), cp);
  check("L08 the same live certificate with no name in the profile -> refused even if the after shape matched", l08.length > 0, l08.join("; "));
  const ok9 = lrun(redeploy(state(sni().certificateId ? { ...sni(), certificateId: certId(CERT).toUpperCase() } : sni()), state(sni())), withCert);
  check("L09 certificate IDs compare case-insensitively", ok9.length === 0, ok9.join("; "));
}

// ---------------------------------------------------------------- Gate 020H: worker image update (gap G4)
{
  const NEW = "d".repeat(64);
  const updAfter = (real = false) => {
    const a = real ? realWorkerWhatIf().changes[3].after : workerAfter();
    a.properties.template.containers[0].image = real
      ? `[format('{0}/cbc-azure-worker@sha256:{1}', ${loginExpr}, '${NEW}')]`
      : `${p.existing.registryName}.azurecr.io/cbc-azure-worker@sha256:${NEW}`;
    return a;
  };
  const updDelta = () => [
    { path: "properties.template.containers", propertyChangeType: "Array", children: [{ path: "0", propertyChangeType: "Modify", children: [
      { path: "image", propertyChangeType: "Modify" },
    ] }] },
    { path: "properties.provisioningState", propertyChangeType: "NoEffect" },
  ];
  const updWhatIf = (real = false) => ({
    status: "Succeeded", error: null, potentialChanges: [], diagnostics: [],
    changes: [
      { resourceId: ids.workerIdentity, changeType: "NoChange" },
      { resourceId: `${ids.registry}/providers/Microsoft.Authorization/roleAssignments/${GUIDS[0]}`, changeType: "NoChange" },
      { resourceId: `${ids.secret(p.worker.webRiskSecretName)}/providers/Microsoft.Authorization/roleAssignments/${GUIDS[1]}`, changeType: "NoChange" },
      { resourceId: ids.workerJob, changeType: "Modify", after: updAfter(real), delta: updDelta() },
      { resourceId: `${ids.rg}/providers/Microsoft.App/containerApps/ca-cbc-web-stg-cc-001`, changeType: "Ignore" },
    ],
  });
  const urun = (w, opts = {}) => checkWhatIf(p, w, { component: "worker-image-update", enabled: true, imageDigest: NEW, now: EV_NOW, ...opts }).problems;
  const ok = urun(updWhatIf());
  check("U01 worker image update (one Modify, image only, identity and roles unchanged) is accepted", ok.length === 0, ok.join("; "));
  const okReal = urun(updWhatIf(true), { compiledTemplate: compiledWorker() });
  check("U02 the real what-if shape is accepted with the compiled worker template", okReal.length === 0, okReal.join("; "));
  const noComp = urun(updWhatIf(true));
  check("U03 the real what-if shape is refused without the compiled template", noComp.length > 0 && noComp.every((m) => /compiled-template/.test(m)), noComp.join("; "));
  const jb = (w) => w.changes.find((c) => c.resourceId === ids.workerJob);
  const jc = (w) => jb(w).after.properties.template.containers[0];
  const negatives = [
    ["U10 the job is created instead of modified", (w) => { jb(w).changeType = "Create"; }],
    ["U11 the job is deleted", (w) => { jb(w).changeType = "Delete"; delete jb(w).after; }],
    ["U12 a new role assignment rides along", (w) => { w.changes.push(wrole(ids.registry, ROLE.acrPull, 2)); }],
    ["U13 an existing role assignment is modified", (w) => { w.changes[1].changeType = "Modify"; }],
    ["U14 the worker identity is modified", (w) => { w.changes[0].changeType = "Modify"; }],
    ["U15 the worker identity is missing", (w) => { w.changes.shift(); }],
    ["U16 the web app is modified alongside", (w) => { w.changes.push({ resourceId: ids.webApp, changeType: "Modify" }); }],
    ["U17 image is not the approved digest", (w) => { jc(w).image = `${p.existing.registryName}.azurecr.io/cbc-azure-worker@sha256:${"e".repeat(64)}`; }],
    ["U18 image from another repository", (w) => { jc(w).image = `${p.existing.registryName}.azurecr.io/cbc-azure-web@sha256:${NEW}`; }],
    ["U19 schedule differs from the profile", (w) => { jb(w).after.properties.configuration.scheduleTriggerConfig.cronExpression = "* * * * *"; }],
    ["U20 provider daily cap raised", (w) => { jc(w).env.find((e) => e.name === "CBC_WORKER_PROVIDER_DAILY_CAP").value = "9999"; }],
    ["U21 a legacy variable added", (w) => { jc(w).env.push({ name: "SUPABASE_SERVICE_ROLE_KEY", value: "x" }); }],
    ["U22 platform retries enabled", (w) => { jb(w).after.properties.configuration.replicaRetryLimit = 3; }],
    ["U23 job moved to the existing environment", (w) => { jb(w).after.properties.environmentId = ids.existingEnvironment; }],
    ["U24 schema evidence tag removed", (w) => { delete jb(w).after.tags.schemaEvidenceSha256; }],
    ["U25 delta changes the evidence tag", (w) => { jb(w).delta.push({ path: "tags.schemaEvidenceSha256", propertyChangeType: "Modify" }); }],
    ["U26 delta changes the schedule", (w) => { jb(w).delta.push({ path: "properties.configuration.scheduleTriggerConfig.cronExpression", propertyChangeType: "Modify" }); }],
    ["U27 delta changes an environment variable", (w) => { jb(w).delta[0].children[0].children.push({ path: "env", propertyChangeType: "Array", children: [{ path: "4", propertyChangeType: "Modify", children: [{ path: "value", propertyChangeType: "Modify" }] }] }); }],
    ["U28 delta changes the secrets", (w) => { jb(w).delta.push({ path: "properties.configuration.secrets", propertyChangeType: "Modify" }); }],
    ["U29 delta changes the identity block", (w) => { jb(w).delta.push({ path: "identity.userAssignedIdentities", propertyChangeType: "Modify" }); }],
    ["U30 delta replaces the whole container", (w) => { jb(w).delta[0] = { path: "properties.template.containers", propertyChangeType: "Modify" }; }],
    ["U31 delta does not change the image", (w) => { jb(w).delta = [{ path: "properties.provisioningState", propertyChangeType: "NoEffect" }]; }],
    ["U32 no delta at all", (w) => { delete jb(w).delta; }],
    ["U33 what-if not succeeded", (w) => { w.status = "Failed"; }],
    ["U34 a warning diagnostic", (w) => { w.diagnostics.push({ level: "Warning", code: "X" }); }],
    ["U35 potential changes it could not evaluate", (w) => { w.potentialChanges.push({ resourceId: ids.workerJob }); }],
    ["U36 duplicate entry for the job", (w) => { w.changes.push(clone(jb(w))); }],
    ["U37 change outside the resource group", (w) => { w.changes.push({ resourceId: "/subscriptions/x/resourceGroups/other/providers/Microsoft.App/jobs/j", changeType: "NoChange" }); }],
    ["U38 secret-looking material in the what-if", (w) => { jc(w).env.push({ name: "CBC_WORKER_DATABASE_URL", value: "postgres://u:hunter2@h/db" }); }],
  ];
  for (const [name, edit] of negatives) {
    let problems = [], threw = null;
    try { problems = urun(mutate(updWhatIf, edit)); } catch (e) { threw = e; }
    check(name + " -> refused", threw === null && problems.length > 0, threw ? "test threw: " + threw.message : "");
  }
  check("U40 refused without an image digest", urun(updWhatIf(), { imageDigest: undefined }).length > 0);
  check("U41 refused with --enabled false", urun(updWhatIf(), { enabled: false }).length > 0);
  check("U42 refused with a principal ID (no role assignment may change)", urun(updWhatIf(), { principalId: WORKER_PID }).length > 0);
  check("U43 refused with schema evidence (activation input, not an update input)", urun(updWhatIf(), { schemaEvidence: EVIDENCE }).length > 0);
  check("U44 refused with live-target evidence", urun(updWhatIf(), { liveTarget: liveTargetFor(EVIDENCE, WORKER_PID) }).length > 0);
  check("U45 refused with a broken compiled template", urun(updWhatIf(true), { compiledTemplate: cwork((t) => { cjob(t).configuration.secrets[0].name = "other"; }) }).length > 0);
  check("U46 refused with an incomplete profile", checkWhatIf(placeholderProfile, updWhatIf(), { component: "worker-image-update", enabled: true, imageDigest: NEW, now: EV_NOW }).problems.length > 0);
  check("U47 the plain worker component still refuses the image-update Modify",
    checkWhatIf(p, updWhatIf(), { component: "worker", enabled: true, imageDigest: NEW, principalId: WORKER_PID, schemaEvidence: EVIDENCE, liveTarget: liveTargetFor(EVIDENCE, WORKER_PID), now: EV_NOW }).problems.length > 0);
  check("U48 web-cutover refuses the worker image update", checkWhatIf(p, updWhatIf(), { component: "web-cutover", enabled: true, imageDigest: NEW, now: EV_NOW }).problems.length > 0);
}
// ---------------------------------------------------------------- Gate 021C: worker settings update
{
  check("S00 the committed profile runs every minute, 3 scans per run in parallel, 55 s per scan",
    p.worker.scheduleCron === "*/1 * * * *" && p.worker.workerBatchSize === 3 && p.worker.workerConcurrency === 3 && p.worker.workerMaxWorkMs === 55000);
  check("S00b the committed profile keeps the provider caps at 96/day and 2,000/month", p.worker.providerDailyCap === 96 && p.worker.providerMonthlyCap === 2000);
  const NEW = "c".repeat(64);
  // The live job today: the 020H shape, schedule every 5 minutes, without the three settings variables.
  const setAfter = (real = false, digest = DIGEST) => {
    const a = real ? realWorkerWhatIf().changes[3].after : workerAfter();
    if (digest !== DIGEST) a.properties.template.containers[0].image = real
      ? `[format('{0}/cbc-azure-worker@sha256:{1}', ${loginExpr}, '${digest}')]`
      : `${p.existing.registryName}.azurecr.io/cbc-azure-worker@sha256:${digest}`;
    return a;
  };
  const envIdx = (name) => workerAfter().properties.template.containers[0].env.findIndex((e) => e.name === name);
  const settingsDelta = (withImage = false) => [
    { path: "properties.configuration.scheduleTriggerConfig.cronExpression", propertyChangeType: "Modify", before: "*/5 * * * *", after: p.worker.scheduleCron },
    { path: "properties.template.containers", propertyChangeType: "Array", children: [{ path: "0", propertyChangeType: "Modify", children: [
      ...(withImage ? [{ path: "image", propertyChangeType: "Modify" }] : []),
      { path: "env", propertyChangeType: "Array", children: ["CBC_WORKER_BATCH_SIZE", "CBC_WORKER_CONCURRENCY", "CBC_WORKER_MAX_WORK_MS"].map((n) => (
        { path: String(envIdx(n)), propertyChangeType: "Create" })) },
    ] }] },
    { path: "properties.provisioningState", propertyChangeType: "NoEffect" },
  ];
  const setWhatIf = ({ real = false, digest = DIGEST, withImage = false } = {}) => ({
    status: "Succeeded", error: null, potentialChanges: [], diagnostics: [],
    changes: [
      { resourceId: ids.workerIdentity, changeType: "NoChange" },
      { resourceId: `${ids.registry}/providers/Microsoft.Authorization/roleAssignments/${GUIDS[0]}`, changeType: "NoChange" },
      { resourceId: `${ids.secret(p.worker.webRiskSecretName)}/providers/Microsoft.Authorization/roleAssignments/${GUIDS[1]}`, changeType: "NoChange" },
      { resourceId: ids.workerJob, changeType: "Modify", after: setAfter(real, digest), delta: settingsDelta(withImage) },
      { resourceId: `${ids.rg}/providers/Microsoft.App/containerApps/ca-cbc-web-stg-cc-001`, changeType: "Ignore" },
    ],
  });
  const srun = (w, opts = {}) => checkWhatIf(p, w, { component: "worker-settings-update", enabled: true, imageDigest: DIGEST, now: EV_NOW, ...opts }).problems;
  const ok = srun(setWhatIf());
  check("S01 schedule and the three settings, image unchanged, is accepted", ok.length === 0, ok.join("; "));
  const okImg = srun(setWhatIf({ digest: NEW, withImage: true }), { imageDigest: NEW });
  check("S02 the same with a new image in one apply is accepted", okImg.length === 0, okImg.join("; "));
  const okReal = srun(setWhatIf({ real: true }), { compiledTemplate: compiledWorker() });
  check("S03 the real what-if shape is accepted with the compiled worker template", okReal.length === 0, okReal.join("; "));
  const noComp = srun(setWhatIf({ real: true }));
  check("S04 the real what-if shape is refused without the compiled template", noComp.length > 0 && noComp.every((m) => /compiled-template/.test(m)), noComp.join("; "));
  const onlyValue = srun(mutate(setWhatIf, (w) => { const j = w.changes[3]; j.delta = [{ path: "properties.template.containers", propertyChangeType: "Array", children: [{ path: "0", propertyChangeType: "Modify", children: [
    { path: "env", propertyChangeType: "Array", children: [{ path: String(envIdx("CBC_WORKER_BATCH_SIZE")), propertyChangeType: "Modify", children: [{ path: "value", propertyChangeType: "Modify" }] }] }] }] }]; }));
  check("S05 a later change of one setting's value alone is accepted", onlyValue.length === 0, onlyValue.join("; "));
  const jb = (w) => w.changes.find((c) => c.resourceId === ids.workerJob);
  const jc = (w) => jb(w).after.properties.template.containers[0];
  const envDelta = (w) => jb(w).delta[1].children[0].children.find((d) => d.path === "env").children;
  const negatives = [
    ["S10 the job is created instead of modified", (w) => { jb(w).changeType = "Create"; }],
    ["S11 a new role assignment rides along", (w) => { w.changes.push(wrole(ids.registry, ROLE.acrPull, 2)); }],
    ["S12 the worker identity is modified", (w) => { w.changes[0].changeType = "Modify"; }],
    ["S13 the web app is modified alongside", (w) => { w.changes.push({ resourceId: ids.webApp, changeType: "Modify" }); }],
    ["S14 predicted batch size differs from the profile", (w) => { jc(w).env.find((e) => e.name === "CBC_WORKER_BATCH_SIZE").value = "10"; }],
    ["S15 predicted concurrency differs from the profile", (w) => { jc(w).env.find((e) => e.name === "CBC_WORKER_CONCURRENCY").value = "4"; }],
    ["S16 predicted work limit differs from the profile", (w) => { jc(w).env.find((e) => e.name === "CBC_WORKER_MAX_WORK_MS").value = "600000"; }],
    ["S17 a setting delivered from a secret", (w) => { const e = jc(w).env.find((x) => x.name === "CBC_WORKER_BATCH_SIZE"); delete e.value; e.secretRef = "web-risk-key"; }],
    ["S18 predicted schedule differs from the profile", (w) => { jb(w).after.properties.configuration.scheduleTriggerConfig.cronExpression = "*/5 * * * *"; }],
    ["S19 an unknown variable is added", (w) => { jc(w).env.push({ name: "CBC_WORKER_LEASE_SECONDS", value: "600" }); envDelta(w).push({ path: String(jc(w).env.length - 1), propertyChangeType: "Create" }); }],
    ["S20 delta changes the daily cap", (w) => { envDelta(w).push({ path: String(envIdx("CBC_WORKER_PROVIDER_DAILY_CAP")), propertyChangeType: "Modify", children: [{ path: "value", propertyChangeType: "Modify" }] }); }],
    ["S21 delta deletes a setting", (w) => { envDelta(w)[0].propertyChangeType = "Delete"; }],
    ["S22 delta creates the database URL variable", (w) => { envDelta(w).push({ path: String(envIdx("CBC_WORKER_DATABASE_URL")), propertyChangeType: "Create" }); }],
    ["S23 delta changes parallelism", (w) => { jb(w).delta.push({ path: "properties.configuration.scheduleTriggerConfig.parallelism", propertyChangeType: "Modify" }); }],
    ["S24 delta changes the replica timeout", (w) => { jb(w).delta.push({ path: "properties.configuration.replicaTimeout", propertyChangeType: "Modify" }); }],
    ["S25 delta changes retries", (w) => { jb(w).delta.push({ path: "properties.configuration.replicaRetryLimit", propertyChangeType: "Modify" }); }],
    ["S26 delta changes the secrets", (w) => { jb(w).delta.push({ path: "properties.configuration.secrets", propertyChangeType: "Modify" }); }],
    ["S27 delta changes the evidence tag", (w) => { jb(w).delta.push({ path: "tags.schemaEvidenceSha256", propertyChangeType: "Modify" }); }],
    ["S28 delta changes the container resources", (w) => { jb(w).delta[1].children[0].children.push({ path: "resources.cpu", propertyChangeType: "Modify" }); }],
    ["S29 delta replaces the whole env array", (w) => { jb(w).delta[1].children[0].children = [{ path: "env", propertyChangeType: "Modify" }]; }],
    ["S30 delta changes only the image (an image update, not a settings update)", (w) => { jb(w).delta = [{ path: "properties.template.containers", propertyChangeType: "Array", children: [{ path: "0", propertyChangeType: "Modify", children: [{ path: "image", propertyChangeType: "Modify" }] }] }]; }],
    ["S31 no delta at all", (w) => { delete jb(w).delta; }],
    ["S32 schema evidence tag removed", (w) => { delete jb(w).after.tags.schemaEvidenceSha256; }],
    ["S33 job moved to the existing environment", (w) => { jb(w).after.properties.environmentId = ids.existingEnvironment; }],
    ["S34 what-if not succeeded", (w) => { w.status = "Failed"; }],
    ["S35 duplicate entry for the job", (w) => { w.changes.push(clone(jb(w))); }],
  ];
  for (const [name, edit] of negatives) {
    let problems = [], threw = null;
    try { problems = srun(mutate(setWhatIf, edit)); } catch (e) { threw = e; }
    check(name + " -> refused", threw === null && problems.length > 0, threw ? "test threw: " + threw.message : "");
  }
  check("S40 refused without an image digest", srun(setWhatIf(), { imageDigest: undefined }).length > 0);
  check("S41 refused when the digest is not the image the job will run", srun(setWhatIf(), { imageDigest: NEW }).length > 0);
  check("S42 refused with --enabled false", srun(setWhatIf(), { enabled: false }).length > 0);
  check("S43 refused with a principal ID", srun(setWhatIf(), { principalId: WORKER_PID }).length > 0);
  check("S44 refused with schema evidence", srun(setWhatIf(), { schemaEvidence: EVIDENCE }).length > 0);
  check("S45 refused with an incomplete profile", checkWhatIf(placeholderProfile, setWhatIf(), { component: "worker-settings-update", enabled: true, imageDigest: DIGEST, now: EV_NOW }).problems.length > 0);
  check("S46 worker-image-update refuses the settings change", checkWhatIf(p, setWhatIf(), { component: "worker-image-update", enabled: true, imageDigest: DIGEST, now: EV_NOW }).problems.length > 0);
  check("S47 the plain worker component refuses the settings Modify",
    checkWhatIf(p, setWhatIf(), { component: "worker", enabled: true, imageDigest: DIGEST, principalId: WORKER_PID, schemaEvidence: EVIDENCE, liveTarget: liveTargetFor(EVIDENCE, WORKER_PID), now: EV_NOW }).problems.length > 0);
  const slow = clone(p); slow.worker.scheduleCron = "*/5 * * * *";
  check("S48 a profile that keeps the old schedule refuses a what-if that moves to every minute",
    checkWhatIf(slow, setWhatIf(), { component: "worker-settings-update", enabled: true, imageDigest: DIGEST, now: EV_NOW }).problems.length > 0);
}
// ---------------------------------------------------------------- Gate 020K: web rollback (S9 runbook section 6)
{
  const NEW = "b".repeat(64);
  const CERT = `${ids.newEnvironment}/managedCertificates/mc-cae-cbc-azweb-c-checkbeforeclick-1234`;
  const rbAfter = () => {
    const a = webAfter();
    a.properties.template.containers[0].image = `${p.existing.registryName}.azurecr.io/cbc-azure-web@sha256:${NEW}`;
    a.properties.configuration.ingress.customDomains = [];
    return a;
  };
  const rbBefore = () => {
    const b = rbAfter();
    b.properties.template.containers[0].env.find((e) => e.name === "CBC_AZURE_PUBLIC_ORIGIN").value = "https://checkbeforeclick.com";
    b.properties.template.scale.minReplicas = 1;
    b.properties.configuration.ingress.customDomains = [{ name: "checkbeforeclick.com", bindingType: "SniEnabled", certificateId: CERT }];
    return b;
  };
  const originIndex = webAfter().properties.template.containers[0].env.findIndex((e) => e.name === "CBC_AZURE_PUBLIC_ORIGIN");
  const rbDelta = () => [
    { path: "properties.configuration.ingress.customDomains", propertyChangeType: "Array", children: [{ path: "0", propertyChangeType: "Delete" }] },
    { path: "properties.template.containers", propertyChangeType: "Array", children: [{ path: "0", propertyChangeType: "Modify", children: [
      { path: "env", propertyChangeType: "Array", children: [{ path: String(originIndex), propertyChangeType: "Modify", children: [{ path: "value", propertyChangeType: "Modify" }] }] },
    ] }] },
    { path: "properties.template.scale.minReplicas", propertyChangeType: "Modify", before: 1, after: 0 },
    { path: "properties.latestRevisionName", propertyChangeType: "NoEffect" },
  ];
  const rbWhatIf = () => ({
    status: "Succeeded", error: null, potentialChanges: [], diagnostics: [],
    changes: [
      { resourceId: ids.webIdentity, changeType: "NoChange" },
      ...GUIDS.map((g) => ({ resourceId: `${ids.registry}/providers/Microsoft.Authorization/roleAssignments/${g}`, changeType: "NoChange" })),
      { resourceId: ids.webApp, changeType: "Modify", before: rbBefore(), after: rbAfter(), delta: rbDelta() },
      { resourceId: `${ids.rg}/providers/Microsoft.App/containerApps/ca-cbc-web-stg-cc-001`, changeType: "Ignore" },
    ],
  });
  const rrun = (w, opts = {}) => checkWhatIf(p, w, { component: "web-rollback", enabled: true, imageDigest: NEW, now: EV_NOW, ...opts }).problems;
  const ok = rrun(rbWhatIf());
  check("K01 rollback what-if (default origin, minReplicas 0, binding removed, same digest) is accepted", ok.length === 0, ok.join("; "));
  const okNoList = rrun(mutate(rbWhatIf, (w) => { delete w.changes[5].after.properties.configuration.ingress.customDomains; w.changes[5].delta[0] = { path: "properties.configuration.ingress.customDomains", propertyChangeType: "Delete" }; }));
  check("K02 rollback that drops the customDomains list entirely is accepted", okNoList.length === 0, okNoList.join("; "));
  const okImg = rrun(mutate(rbWhatIf, (w) => { w.changes[5].delta[1].children[0].children.push({ path: "image", propertyChangeType: "Modify" }); }));
  check("K03 rollback that also returns to an earlier approved image is accepted", okImg.length === 0, okImg.join("; "));
  const web = (w) => w.changes.find((c) => c.resourceId === ids.webApp);
  const negatives = [
    ["K10 the web app is created instead of modified", (w) => { web(w).changeType = "Create"; }],
    ["K11 the web app is deleted", (w) => { web(w).changeType = "Delete"; delete web(w).after; }],
    ["K12 a new role assignment rides along", (w) => { w.changes.push(role(ids.registry, ROLE.acrPull, 0)); w.changes[1].resourceId += "x"; }],
    ["K13 the web identity is modified", (w) => { w.changes[0].changeType = "Modify"; }],
    ["K14 the web identity is missing", (w) => { w.changes.shift(); }],
    ["K15 another resource is modified", (w) => { w.changes.push({ resourceId: `${ids.rg}/providers/Microsoft.App/containerApps/ca-cbc-web-stg-cc-001x`, changeType: "Modify" }); }],
    ["K16 origin stays on the custom domain", (w) => { web(w).after.properties.template.containers[0].env.find((e) => e.name === "CBC_AZURE_PUBLIC_ORIGIN").value = "https://checkbeforeclick.com"; }],
    ["K17 origin moves somewhere else", (w) => { web(w).after.properties.template.containers[0].env.find((e) => e.name === "CBC_AZURE_PUBLIC_ORIGIN").value = "https://evil.example"; }],
    ["K18 minReplicas stays 1", (w) => { web(w).after.properties.template.scale.minReplicas = 1; }],
    ["K19 image is not the approved digest", (w) => { web(w).after.properties.template.containers[0].image = `${p.existing.registryName}.azurecr.io/cbc-azure-web@sha256:${"c".repeat(64)}`; }],
    ["K20 the custom domain binding is kept", (w) => { web(w).after.properties.configuration.ingress.customDomains = [{ name: "checkbeforeclick.com", bindingType: "Disabled" }]; }],
    ["K21 another custom domain is added", (w) => { web(w).after.properties.configuration.ingress.customDomains = [{ name: "www.checkbeforeclick.com", bindingType: "Disabled" }]; }],
    ["K22 delta creates a custom domain", (w) => { web(w).delta[0].children[0].propertyChangeType = "Create"; }],
    ["K23 delta changes an environment variable other than the origin", (w) => { web(w).delta[1].children[0].children[0].children[0].path = "3"; }],
    ["K24 delta changes the identity block", (w) => { web(w).delta.push({ path: "identity.userAssignedIdentities", propertyChangeType: "Modify" }); }],
    ["K25 delta changes ingress.allowInsecure", (w) => { web(w).delta.push({ path: "properties.configuration.ingress.allowInsecure", propertyChangeType: "Modify" }); }],
    ["K26 delta changes the secrets", (w) => { web(w).delta.push({ path: "properties.configuration.secrets", propertyChangeType: "Modify" }); }],
    ["K27 delta replaces the whole container", (w) => { web(w).delta[1] = { path: "properties.template.containers", propertyChangeType: "Modify" }; }],
    ["K28 delta raises maxReplicas", (w) => { web(w).delta.push({ path: "properties.template.scale.maxReplicas", propertyChangeType: "Modify" }); }],
    ["K29 no delta at all", (w) => { delete web(w).delta; }],
    ["K30 web app moved to the existing environment", (w) => { web(w).after.properties.managedEnvironmentId = ids.existingEnvironment; }],
    ["K31 insecure ingress", (w) => { web(w).after.properties.configuration.ingress.allowInsecure = true; }],
    ["K32 a legacy variable added", (w) => { web(w).after.properties.template.containers[0].env.push({ name: "SUPABASE_SERVICE_ROLE_KEY", value: "x" }); }],
    ["K33 what-if not succeeded", (w) => { w.status = "Failed"; }],
    ["K34 a warning diagnostic", (w) => { w.diagnostics.push({ level: "Warning", code: "X" }); }],
    ["K35 potential changes it could not evaluate", (w) => { w.potentialChanges.push({ resourceId: ids.webApp }); }],
    ["K36 duplicate entry for the web app", (w) => { w.changes.push(clone(web(w))); }],
    ["K37 change outside the resource group", (w) => { w.changes.push({ resourceId: "/subscriptions/x/resourceGroups/other/providers/Microsoft.App/containerApps/a", changeType: "NoChange" }); }],
    ["K38 the managed certificate is deleted", (w) => { w.changes.push({ resourceId: CERT, changeType: "Delete" }); }],
  ];
  for (const [name, edit] of negatives) {
    let problems = [], threw = null;
    try { problems = rrun(mutate(rbWhatIf, edit)); } catch (e) { threw = e; }
    check(name + " -> refused", threw === null && problems.length > 0, threw ? "test threw: " + threw.message : "");
  }
  check("K40 refused without an image digest", rrun(rbWhatIf(), { imageDigest: undefined }).length > 0);
  check("K41 refused with --enabled false", rrun(rbWhatIf(), { enabled: false }).length > 0);
  check("K42 refused with a principal ID that is not a GUID", rrun(rbWhatIf(), { principalId: "x" }).length > 0);
  check("K43 refused with schema evidence", rrun(rbWhatIf(), { schemaEvidence: EVIDENCE }).length > 0);
  check("K44 refused with an incomplete profile", checkWhatIf(placeholderProfile, rbWhatIf(), { component: "web-rollback", enabled: true, imageDigest: NEW, now: EV_NOW }).problems.length > 0);
  check("K45 refused with a broken compiled template", rrun(rbWhatIf(), { compiledTemplate: cweb((t) => { capp(t).configuration.secrets[0].name = "other"; }) }).length > 0);
  check("K46 the plain web component refuses the rollback Modify", checkWhatIf(p, rbWhatIf(), { component: "web", enabled: true, imageDigest: NEW, now: EV_NOW }).problems.length > 0);
  check("K47 web-cutover refuses the rollback", checkWhatIf({ ...clone(p), cutover: { customDomainName: "checkbeforeclick.com", publicOrigin: "https://checkbeforeclick.com", customDomainCertificateName: "", minReplicas: 1 } }, rbWhatIf(), { component: "web-cutover", enabled: true, imageDigest: NEW, now: EV_NOW }).problems.length > 0);
  check("K48 web-rollback refuses the worker image update shape", rrun({ status: "Succeeded", error: null, potentialChanges: [], diagnostics: [], changes: [{ resourceId: ids.workerJob, changeType: "Modify" }] }).length > 0);
}
// ---------------------------------------------------------------- Gate 020M: the real shape of a web Modify what-if
// Captured 2026-12-18 (S9 step 4.3 what-if, founder's session): Azure shows the four existing role assignments as a
// principalId Modify (live GUID -> unresolved reference), unresolved reference() values in the app as a Modify from
// their literal value, and defaults the template does not state as a Delete. Fixtures follow that shape.
{
  const cp = clone(p);
  cp.cutover = { customDomainName: "checkbeforeclick.com", publicOrigin: "https://checkbeforeclick.com", customDomainCertificateName: "", minReplicas: 1 };
  const NEW = "b".repeat(64);
  const PID = WEB_PID;
  const CLIENT = "449f98e5-513d-43b2-a4d4-767f540b898c";
  const envIdx = (n) => webAfter().properties.template.containers[0].env.findIndex((e) => e.name === n);
  const clientExpr = `[reference('${ids.webIdentity}', '2023-01-31').clientId]`;
  const fullPrincipal = `[reference('${ids.webIdentity}', '2023-01-31').principalId]`;
  const secretNames = [p.web.oidcStateSecretName, p.web.oidcClientKeySecretName, p.web.oidcClientCertSecretName];
  // live state: literal values, the default-domain or cutover settings, Azure's defaults filled in
  const live = (origin, minReplicas, domains) => {
    const b = webAfter();
    const c = b.properties.template.containers[0];
    c.image = `${p.existing.registryName}.azurecr.io/cbc-azure-web@sha256:${NEW}`;
    c.env.find((e) => e.name === "CBC_AZURE_PUBLIC_ORIGIN").value = origin;
    c.env.find((e) => e.name === "AZURE_CLIENT_ID").value = CLIENT;
    b.properties.template.scale.minReplicas = minReplicas;
    b.properties.configuration.ingress.traffic = [{ latestRevision: true, weight: 100 }];
    if (domains) b.properties.configuration.ingress.customDomains = domains;
    b.properties.configuration.maxInactiveRevisions = 100;
    b.properties.runningStatus = "Running";
    b.properties.workloadProfileName = "Consumption";
    return b;
  };
  // predicted state: unresolved expressions, masked secret names, no defaults
  const predicted = (origin, minReplicas, domains) => {
    const a = webAfter();
    a.properties.configuration.registries[0].server = `[${loginExpr}]`;
    a.properties.configuration.secrets = secretNames.map((n) => ({ identity: ids.webIdentity, keyVaultUrl: kvExpr(n), name: MASKED }));
    const c = a.properties.template.containers[0];
    c.image = `[format('{0}/cbc-azure-web@sha256:{1}', ${loginExpr}, '${NEW}')]`;
    for (const e of c.env) if (e.secretRef) e.secretRef = MASKED;
    c.env.find((e) => e.name === "CBC_AZURE_PUBLIC_ORIGIN").value = origin;
    c.env.find((e) => e.name === "AZURE_CLIENT_ID").value = clientExpr;
    a.properties.template.scale.minReplicas = minReplicas;
    a.properties.configuration.ingress.customDomains = domains;
    return a;
  };
  const noise = () => [
    { path: "properties.configuration.ingress.traffic", propertyChangeType: "Delete", before: [{ latestRevision: true, weight: 100 }], after: null },
    { path: "properties.configuration.maxInactiveRevisions", propertyChangeType: "Delete", before: 100, after: null },
    { path: "properties.configuration.registries", propertyChangeType: "Array", children: [{ path: "0", propertyChangeType: "Modify", children: [
      { path: "server", propertyChangeType: "Modify", before: `${p.existing.registryName}.azurecr.io`, after: `[${loginExpr}]` }] }] },
    { path: "properties.configuration.secrets", propertyChangeType: "Array", children: secretNames.map((n, i) => ({ path: String(i), propertyChangeType: "Modify", children: [
      { path: "keyVaultUrl", propertyChangeType: "Modify", before: kvUrl(n), after: kvExpr(n) }] })) },
    { path: "properties.runningStatus", propertyChangeType: "Delete", before: "Running", after: null },
    { path: "properties.workloadProfileName", propertyChangeType: "Delete", before: "Consumption", after: null },
  ];
  const containerDelta = (originBefore, originAfter) => ({ path: "properties.template.containers", propertyChangeType: "Array", children: [{ path: "0", propertyChangeType: "Modify", children: [
    { path: "env", propertyChangeType: "Array", children: [
      { path: String(envIdx("CBC_AZURE_PUBLIC_ORIGIN")), propertyChangeType: "Modify", children: [{ path: "value", propertyChangeType: "Modify", before: originBefore, after: originAfter }] },
      { path: String(envIdx("AZURE_CLIENT_ID")), propertyChangeType: "Modify", children: [{ path: "value", propertyChangeType: "Modify", before: CLIENT, after: clientExpr }] },
    ] },
    { path: "image", propertyChangeType: "Modify", before: `${p.existing.registryName}.azurecr.io/cbc-azure-web@sha256:${NEW}`, after: `[format('{0}/cbc-azure-web@sha256:{1}', ${loginExpr}, '${NEW}')]` },
  ] }] });
  const roleScopes = [[ids.registry, ROLE.acrPull], [ids.secret(p.web.oidcStateSecretName), ROLE.kvSecretsUser],
    [ids.secret(p.web.oidcClientKeySecretName), ROLE.kvSecretsUser], [ids.secret(p.web.oidcClientCertSecretName), ROLE.kvSecretsUser]];
  const roleRefresh = ([scope, r], i) => ({
    resourceId: `${scope}/providers/Microsoft.Authorization/roleAssignments/${GUIDS[i]}`, changeType: "Modify",
    before: { properties: { principalId: PID, roleDefinitionId: ids.roleDef(r) } },
    after: { properties: { principalId: fullPrincipal, roleDefinitionId: ids.roleDef(r) } },
    delta: [
      { path: "properties.principalId", propertyChangeType: "Modify", before: PID, after: fullPrincipal },
      { path: "properties.principalType", propertyChangeType: "NoEffect", before: null, after: "ServicePrincipal" },
    ],
  });
  const envelope = (webChange) => ({ status: "Succeeded", error: null, potentialChanges: [], diagnostics: [], changes: [
    { resourceId: ids.webIdentity, changeType: "NoChange" },
    ...roleScopes.map(roleRefresh),
    webChange,
    { resourceId: `${ids.rg}/providers/Microsoft.App/containerApps/ca-cbc-web-stg-cc-001`, changeType: "Ignore" },
  ] });
  const realCut = () => envelope({ resourceId: ids.webApp, changeType: "Modify",
    before: live(p.web.publicOrigin, 0, undefined),
    after: predicted(cp.cutover.publicOrigin, 1, [{ name: "checkbeforeclick.com", bindingType: "Disabled" }]),
    delta: [
      ...noise(),
      { path: "properties.configuration.ingress.customDomains", propertyChangeType: "Create", before: null, after: [{ name: "checkbeforeclick.com", bindingType: "Disabled" }] },
      containerDelta(p.web.publicOrigin, cp.cutover.publicOrigin),
      { path: "properties.template.scale.minReplicas", propertyChangeType: "Modify", before: 0, after: 1 },
    ] });
  const CERTID = `${ids.newEnvironment}/managedCertificates/mc-cae-cbc-azweb-c-checkbeforeclick-1234`;
  const realRb = () => envelope({ resourceId: ids.webApp, changeType: "Modify",
    before: live(cp.cutover.publicOrigin, 1, [{ name: "checkbeforeclick.com", bindingType: "SniEnabled", certificateId: CERTID }]),
    after: predicted(p.web.publicOrigin, 0, []),
    delta: [
      ...noise(),
      { path: "properties.configuration.ingress.customDomains", propertyChangeType: "Array", children: [{ path: "0", propertyChangeType: "Delete" }] },
      containerDelta(cp.cutover.publicOrigin, p.web.publicOrigin),
      { path: "properties.template.scale.minReplicas", propertyChangeType: "Modify", before: 1, after: 0 },
    ] });
  const mrun = (w, opts = {}) => checkWhatIf(cp, w, { component: "web-cutover", enabled: true, imageDigest: NEW, compiledTemplate: compiledWeb(), principalId: PID, now: EV_NOW, ...opts }).problems;
  const mrb = (w, opts = {}) => checkWhatIf(p, w, { component: "web-rollback", enabled: true, imageDigest: NEW, compiledTemplate: compiledWeb(), principalId: PID, now: EV_NOW, ...opts }).problems;
  const okC = mrun(realCut());
  check("M01 real-shape cutover what-if (role refresh, unresolved references, defaults) is accepted with --principal-id", okC.length === 0, okC.join("; "));
  const okR = mrb(realRb());
  check("M02 real-shape rollback what-if is accepted with --principal-id", okR.length === 0, okR.join("; "));
  const appC = (w) => w.changes.find((c) => c.resourceId === ids.webApp);
  const leaf = (w, path) => {
    const find = (list, pre) => { for (const d of list ?? []) { const q = pre ? pre + "." + d.path : d.path; if (q === path) return d; const r = find(d.children, q); if (r) return r; } return null; };
    return find(appC(w).delta, "");
  };
  const roleNegatives = [
    ["M10 role Modify without --principal-id", null, { principalId: undefined }],
    ["M11 role Modify with a different --principal-id", null, { principalId: WORKER_PID }],
    ["M12 a role assignment held by another principal", (w) => { w.changes[1].before.properties.principalId = WORKER_PID; w.changes[1].delta[0].before = WORKER_PID; }],
    ["M13 a role assignment would change its role", (w) => { w.changes[1].after.properties.roleDefinitionId = ids.roleDef(ROLE.kvSecretsUser); }],
    ["M14 a role assignment Modify at an unexpected scope", (w) => { w.changes[1].resourceId = `${ids.vault}/providers/Microsoft.Authorization/roleAssignments/${GUIDS[0]}`; }],
    ["M15 a role assignment rebound to the worker identity", (w) => { w.changes[2].after.properties.principalId = COMPILED_PRINCIPAL("workerIdentityName"); }],
    ["M16 a role assignment delta changes another property", (w) => { w.changes[3].delta.push({ path: "properties.condition", propertyChangeType: "Create", after: "x" }); }],
    ["M17 a role assignment targets a non-ServicePrincipal", (w) => { w.changes[4].after.properties.principalType = "User"; }],
    ["M18 a role assignment Modify with no delta", (w) => { delete w.changes[4].delta; }],
    ["M19 registry server before is another registry", (w) => { leaf(w, "properties.configuration.registries.0.server").before = "evilregistry.azurecr.io"; }],
    ["M20 Key Vault URL before is another secret", (w) => { leaf(w, "properties.configuration.secrets.1.keyVaultUrl").before = kvUrl("other-secret"); }],
    ["M21 Key Vault URL expression for another secret", (w) => { leaf(w, "properties.configuration.secrets.2.keyVaultUrl").after = kvExpr("other-secret"); appC(w).after.properties.configuration.secrets[2].keyVaultUrl = kvExpr("other-secret"); }],
    ["M22 a fourth secret URL change", (w) => { leaf(w, "properties.configuration.secrets").children.push({ path: "3", propertyChangeType: "Modify", children: [{ path: "keyVaultUrl", propertyChangeType: "Modify", before: kvUrl("x"), after: kvExpr("x") }] }); }],
    ["M23 AZURE_CLIENT_ID now references another identity", (w) => { leaf(w, `properties.template.containers.0.env.${envIdx("AZURE_CLIENT_ID")}.value`).after = `[reference('${ids.workerIdentity}', '2023-01-31').clientId]`; }],
    ["M24 AZURE_CLIENT_ID before is not a GUID", (w) => { leaf(w, `properties.template.containers.0.env.${envIdx("AZURE_CLIENT_ID")}.value`).before = "attacker"; }],
    ["M25 the client-ID rule applied to another variable", (w) => { leaf(w, "properties.template.containers.0.env").children[1].path = String(envIdx("CBC_DATABASE_URL")); }],
    ["M26 traffic Delete from a split", (w) => { leaf(w, "properties.configuration.ingress.traffic").before = [{ revisionName: "a", weight: 50 }, { latestRevision: true, weight: 50 }]; }],
    ["M27 traffic Modify instead of Delete", (w) => { leaf(w, "properties.configuration.ingress.traffic").propertyChangeType = "Modify"; }],
    ["M28 maxInactiveRevisions Delete from a non-default", (w) => { leaf(w, "properties.configuration.maxInactiveRevisions").before = 5; }],
    ["M29 workloadProfileName Delete from a dedicated profile", (w) => { leaf(w, "properties.workloadProfileName").before = "D4"; }],
    ["M30 runningStatus Modify", (w) => { leaf(w, "properties.runningStatus").propertyChangeType = "Modify"; }],
    ["M31 another property Delete", (w) => { appC(w).delta.push({ path: "properties.configuration.dapr", propertyChangeType: "Delete", before: { enabled: true } }); }],
    ["M32 registry server rule used as a Create", (w) => { leaf(w, "properties.configuration.registries.0.server").propertyChangeType = "Create"; }],
  ];
  for (const [name, edit, opts] of roleNegatives) {
    let cut = [], rb = [], threw = null;
    try {
      cut = mrun(edit ? mutate(realCut, edit) : realCut(), opts ?? {});
      rb = mrb(edit ? mutate(realRb, edit) : realRb(), opts ?? {});
    } catch (e) { threw = e; }
    check(name + " -> refused by web-cutover and web-rollback", threw === null && cut.length > 0 && rb.length > 0, threw ? "test threw: " + threw.message : `cutover ${cut.length}, rollback ${rb.length}`);
  }
  check("M40 --principal-id that is not a GUID is refused", mrun(realCut(), { principalId: "not-a-guid" }).length > 0 && mrb(realRb(), { principalId: "not-a-guid" }).length > 0);
  check("M41 the plain web component still refuses the real-shape cutover", checkWhatIf(cp, realCut(), { component: "web", enabled: true, imageDigest: NEW, compiledTemplate: compiledWeb(), principalId: PID, now: EV_NOW }).problems.length > 0);
  check("M42 worker-image-update still refuses a role-assignment Modify", checkWhatIf(p, realCut(), { component: "worker-image-update", enabled: true, imageDigest: NEW, now: EV_NOW }).problems.length > 0);
  check("M43 real-shape cutover is refused without --compiled-template (masked secret names)", mrun(realCut(), { compiledTemplate: undefined }).length > 0);
}
console.log(`\n=== Gate 008D clean-start what-if guard: ${passed} passed, ${failed} failed ===`);
process.exitCode = failed ? 1 : 0;
