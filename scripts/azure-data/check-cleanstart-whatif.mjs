// Gate 008D: offline guard for a founder-captured `az deployment group what-if` of the clean-start Azure-native
// web (azure-only-web.bicep) or URL worker (azure-url-worker-job.bicep).
//
// It never contacts Azure, never reads secrets and never deploys. Input is the JSON an authorized operator
// captured with read-only what-if (`--no-pretty-print --output json`); expectations come from
// infra/azure/cleanstart/cutover-profile.json. Any doubt fails closed. Passing this guard is NECESSARY, not
// sufficient: a human still reviews the what-if before any separately approved apply.
//
// Usage:
//   node scripts/azure-data/check-cleanstart-whatif.mjs --profile <profile.json> --component web|worker|worker-identity|network \
//     --enabled true|false --whatif <whatif.json> [--image-digest <64 hex>] [--principal-id <guid>]
//   --principal-id: the intended identity's principal (object) ID from authenticated evidence; required only when
//   the what-if shows concrete principal GUIDs instead of the unresolved compiled expression.
//   --compiled-template: the ARM JSON from `az bicep build` of the component's template (azure-only-web.bicep for web,
//   azure-url-worker-job.bicep for worker) at the SAME commit as the what-if. Required when the what-if masks secret
//   names (`*******`) or omits principalType, as real Azure what-if output does (Gate 020A step 5, 2026-12-16); those
//   fields are then proven from the template.
//   --component web-cutover (Gate 020F, S9 runbook step 4.3): a what-if of azure-only-web.bicep that MODIFIES the existing web
//   app for the custom domain. Expectations come from the profile's `cutover` section (origin, hostname, certificate
//   name, minReplicas); needs --enabled true, --image-digest and, for real what-if output, --compiled-template.
//   Gate 020M: real output also shows the four web role assignments as a principalId Modify; then --principal-id
//   (the web identity's principal ID from read-only `az identity show`) is required for web-cutover and web-rollback.
//   --component web-rollback (Gate 020K, S9 runbook section 6): a what-if of azure-only-web.bicep that MODIFIES the
//   existing web app back to the profile's `web` section: the default-domain origin, its minReplicas and no custom
//   domain binding. Needs --enabled true, --image-digest and, for real what-if output, --compiled-template.
//   --component worker-image-update (Gate 020H): a what-if of azure-url-worker-job.bicep that MODIFIES only the image
//   of the existing, already activated worker job. Needs --enabled true, --image-digest (the new worker digest) and,
//   for real what-if output, --compiled-template; refuses --principal-id and schema/live-target evidence.
//   --component worker-settings-update (Gate 021C): a what-if of azure-url-worker-job.bicep that MODIFIES the existing
//   worker job's schedule and CBC_WORKER_BATCH_SIZE / _CONCURRENCY / _MAX_WORK_MS to the profile's values, optionally
//   with a new image. Same inputs and refusals as worker-image-update; --image-digest is the digest the job will run.
//   node scripts/azure-data/check-cleanstart-whatif.mjs --compiled-drift --web <web.arm.json> --worker <worker.arm.json> --network <net.arm.json>
import { readFileSync } from "node:fs";
import { checkSchemaEvidence, isMain } from "./check-schema-evidence.mjs";
import { checkLiveTargetEvidence } from "./check-live-target-evidence.mjs";

export const ROLE = {
  acrPull: "7f951dda-4ed3-4680-a7ca-43fe172d538d",
  kvSecretsUser: "4633458b-17de-408a-b874-0445c86b69e6",
};
const LEGACY_WEB_IDENTITY = "id-cbc-web-cc-001";
const NAME = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;
const SECRET_NAME = /^[A-Za-z0-9-]{1,127}$/;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DIGEST = /^[0-9a-f]{64}$/;
// The worker's lease (DEFAULT_WORKER_CONFIG.leaseSeconds; the template never sets CBC_WORKER_LEASE_SECONDS).
const WORKER_LEASE_MS = 120000;
// Gate 021C: worker settings delivered as plain environment variables, and the profile field each must equal.
const WORKER_SETTINGS_ENV = { CBC_WORKER_BATCH_SIZE: "workerBatchSize", CBC_WORKER_CONCURRENCY: "workerConcurrency", CBC_WORKER_MAX_WORK_MS: "workerMaxWorkMs" };
const FORBIDDEN_ENV = /SUPABASE|INNGEST|SERVICE_ROLE|PASSWORD|GOOGLE_WEB_RISK|WEB_RISK/i;
const SECRETISH = [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, /postgres(ql)?:\/\/[^:\s/@]+:[^@\s]+@/i, /AccountKey=/i, /\bsig=[A-Za-z0-9%]{20,}/, /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\./];

const lc = (s) => String(s ?? "").toLowerCase();
const isPlaceholder = (v) => typeof v === "string" && v.startsWith("REQUIRED:");
// Real what-if output masks Container Apps secret names and secretRefs with exactly this string.
export const MASKED = "*******";
// The web app's three Key Vault secrets, in template order: Container Apps secret name, the template parameter
// holding the Key Vault secret name, and the environment variable that consumes it.
export const WEB_SECRETS = [
  { name: "oidc-state-keys", param: "oidcStateSecretName", env: "CBC_AZURE_OIDC_STATE_KEYS" },
  { name: "oidc-client-private-key", param: "oidcClientKeySecretName", env: "CBC_AZURE_OIDC_CLIENT_PRIVATE_KEY_PEM_B64" },
  { name: "oidc-client-certificate", param: "oidcClientCertSecretName", env: "CBC_AZURE_OIDC_CLIENT_CERT_PEM_B64" },
];

// ------------------------------------------------------------------------------------------- profile
export function validateProfile(p, { requireComplete }) {
  const problems = [];
  const need = (cond, msg) => { if (!cond) problems.push(msg); };
  need(p && p.schemaVersion === 1, "profile schemaVersion must be 1");
  if (!p) return problems;
  const text = JSON.stringify(p);
  for (const re of SECRETISH) need(!re.test(text), "profile contains secret-looking material (" + re.source.slice(0, 24) + ")");
  const placeholders = [];
  (function walk(v, path) {
    if (isPlaceholder(v)) placeholders.push(path);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, path ? path + "." + k : k);
  })(p, "");
  if (requireComplete) need(placeholders.length === 0, "profile still has REQUIRED placeholders: " + placeholders.join(", "));

  const filled = (v) => !isPlaceholder(v);
  if (filled(p.subscriptionId)) need(GUID.test(p.subscriptionId), "subscriptionId must be a lowercase GUID");
  if (filled(p.tenantId)) need(GUID.test(p.tenantId), "tenantId must be a lowercase GUID");
  need(/^[A-Za-z0-9._()-]{1,90}$/.test(p.resourceGroup ?? ""), "resourceGroup invalid");
  need(p.location === "canadacentral", "location must stay canadacentral (existing environment region)");
  const e = p.existing ?? {}, w = p.web ?? {}, k = p.worker ?? {}, d = p.database ?? {};
  for (const n of ["environmentName", "registryName", "keyVaultName", "postgresServerName"]) need(typeof e[n] === "string" && e[n].length > 2, "existing." + n + " required");
  for (const n of ["webIdentityName", "webAppName"]) need(NAME.test(w[n] ?? ""), "web." + n + " invalid");
  for (const n of ["workerIdentityName", "workerJobName"]) need(NAME.test(k[n] ?? ""), "worker." + n + " invalid");
  for (const n of ["oidcStateSecretName", "oidcClientKeySecretName", "oidcClientCertSecretName"]) need(SECRET_NAME.test(w[n] ?? ""), "web." + n + " invalid");
  need(new Set([w.oidcStateSecretName, w.oidcClientKeySecretName, w.oidcClientCertSecretName]).size === 3, "the three OIDC secrets must be distinct");
  need(SECRET_NAME.test(k.webRiskSecretName ?? ""), "worker.webRiskSecretName invalid");
  need(w.webIdentityName !== LEGACY_WEB_IDENTITY, "web identity must not be the legacy broad-vault identity " + LEGACY_WEB_IDENTITY);
  need(w.webIdentityName !== k.workerIdentityName, "web and worker identities must differ");
  need(w.minReplicas === 0, "web.minReplicas must be 0 until a deliberate always-on cost decision");
  need(["*/1 * * * *", "*/5 * * * *", "*/15 * * * *", "0 * * * *"].includes(k.scheduleCron), "worker.scheduleCron must be an allowed template value");
  // Gate 021C: the template's ranges, plus the worker's own rule (azureWorkerConfig.ts, 120 s lease): concurrency <= batch,
  // and ceil(batch / concurrency) rounds of maxWorkMs must fit in the lease less 5 s. A refused combination would make
  // every run abort without claiming, so it is refused here before any apply.
  need(Number.isInteger(k.workerBatchSize) && k.workerBatchSize >= 1 && k.workerBatchSize <= 3, "worker.workerBatchSize must be an integer 1..3");
  need(Number.isInteger(k.workerConcurrency) && k.workerConcurrency >= 1 && k.workerConcurrency <= 3, "worker.workerConcurrency must be an integer 1..3");
  need(Number.isInteger(k.workerMaxWorkMs) && k.workerMaxWorkMs >= 1000 && k.workerMaxWorkMs <= 60000, "worker.workerMaxWorkMs must be an integer 1000..60000");
  need(!(k.workerConcurrency > k.workerBatchSize), "worker.workerConcurrency must not exceed worker.workerBatchSize");
  need(!(Math.ceil(k.workerBatchSize / k.workerConcurrency) * k.workerMaxWorkMs > WORKER_LEASE_MS - 5000), "worker.workerBatchSize, workerConcurrency and workerMaxWorkMs must fit one run inside the worker's 120 s lease");
  need(Number.isInteger(k.providerDailyCap) && k.providerDailyCap >= 0 && k.providerDailyCap <= 300, "worker.providerDailyCap must be an integer 0..300");
  need(Number.isInteger(k.providerMonthlyCap) && k.providerMonthlyCap >= 0 && k.providerMonthlyCap <= 5000, "worker.providerMonthlyCap must be an integer 0..5000");
  need(Number.isInteger(k.providerDailyCap) && Number.isInteger(k.providerMonthlyCap) && k.providerDailyCap <= k.providerMonthlyCap, "worker.providerDailyCap must not exceed providerMonthlyCap");
  need(d.host === `${e.postgresServerName}.postgres.database.azure.com`, "database.host must be the existing server FQDN");
  need(/^[a-z_][a-z0-9_]{0,62}$/.test(d.name ?? "") && !["postgres", "azure_maintenance", "azure_sys"].includes(d.name), "database.name invalid or reserved");
  need(d.webRole === "cbc_app" && d.workerRole === "cbc_worker", "database roles must be cbc_app / cbc_worker (templates hard-code them)");
  const protectedKeys = new Set((p.protectedExisting ?? []).map((r) => lc(r.type) + "/" + lc(r.name)));
  need(protectedKeys.size >= 8, "protectedExisting must list the existing CBC resources");
  for (const [type, name] of [["Microsoft.ManagedIdentity/userAssignedIdentities", w.webIdentityName], ["Microsoft.App/containerApps", w.webAppName],
    ["Microsoft.ManagedIdentity/userAssignedIdentities", k.workerIdentityName], ["Microsoft.App/jobs", k.workerJobName]]) {
    need(!protectedKeys.has(lc(type) + "/" + lc(name)), `new ${type} ${name} collides with a protected existing resource`);
  }
  if (filled(w.publicOrigin)) {
    let ok = false;
    try { const u = new URL(w.publicOrigin); ok = u.protocol === "https:" && u.origin === w.publicOrigin; } catch { /* invalid */ }
    need(ok, "web.publicOrigin must be a canonical https origin");
  }
  problems.push(...validateNetworkProfile(p, protectedKeys));
  if (filled(w.oidcIssuer)) need(/^https:\/\/[a-z0-9.-]+\/(?:[A-Za-z0-9._~-]+\/)+v2\.0$/.test(w.oidcIssuer), "web.oidcIssuer must be an https .../v2.0 issuer");
  if (filled(w.oidcClientId)) need(GUID.test(w.oidcClientId), "web.oidcClientId must be a lowercase GUID");
  if (p.cutover !== undefined) problems.push(...validateCutoverProfile(p.cutover));
  return problems;
}

// Gate 020F (S9 runbook gap G1): the custom-domain cutover of the EXISTING web app. The section is separate from
// `web`, which still pins the default-domain deployment the app was created with.
const HOSTNAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
function validateCutoverProfile(c) {
  const problems = [];
  const need = (cond, msg) => { if (!cond) problems.push("cutover." + msg); };
  if (!c || typeof c !== "object") return ["cutover section must be an object"];
  const known = ["_note", "customDomainName", "publicOrigin", "customDomainCertificateName", "minReplicas"];
  for (const k of Object.keys(c)) need(known.includes(k), k + " is not a known cutover field");
  need(HOSTNAME.test(c.customDomainName ?? "") && !/azurecontainerapps\.io$/.test(c.customDomainName ?? ""), "customDomainName must be a lower-case custom hostname");
  need(c.publicOrigin === "https://" + c.customDomainName, "publicOrigin must be exactly https://<customDomainName>");
  need(c.customDomainCertificateName === "" || /^[A-Za-z0-9][A-Za-z0-9.-]{0,258}[A-Za-z0-9]$/.test(c.customDomainCertificateName ?? ""), "customDomainCertificateName must be '' (no certificate yet) or a certificate name");
  need(c.minReplicas === 0 || c.minReplicas === 1, "minReplicas must be 0 or 1 (the template allows nothing else)");
  return problems;
}

// ------------------------------------------------------------------------------------------- network profile
// IPv4 CIDR helpers (no dependency).
export function parseCidr(cidr) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(String(cidr ?? ""));
  if (!m) return null;
  const octets = m.slice(1, 5).map(Number), bits = Number(m[5]);
  if (octets.some((o) => o > 255) || bits > 32) return null;
  const ip = ((octets[0] << 24) >>> 0) + (octets[1] << 16) + (octets[2] << 8) + octets[3];
  const size = 2 ** (32 - bits);
  if (ip % size !== 0) return null;                       // must be the network address, not a host inside it
  return { start: ip, end: ip + size - 1, bits };
}
const inside = (a, b) => a.start >= b.start && a.end <= b.end;
const overlaps = (a, b) => a.start <= b.end && b.start <= a.end;
const RFC1918 = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"].map(parseCidr);

function validateNetworkProfile(p, protectedKeys) {
  const problems = [];
  const need = (cond, msg) => { if (!cond) problems.push(msg); };
  const n = p.network;
  need(n && typeof n === "object", "network section required (Gate 008E private network)");
  if (!n) return problems;
  for (const k of ["vnetName", "environmentName", "privateEndpointName"]) need(NAME.test(n[k] ?? ""), "network." + k + " invalid");
  need(n.environmentName !== p.existing?.environmentName, "network.environmentName must be a NEW environment, not the existing " + p.existing?.environmentName);
  for (const [type, name] of [["Microsoft.Network/virtualNetworks", n.vnetName], ["Microsoft.App/managedEnvironments", n.environmentName], ["Microsoft.Network/privateEndpoints", n.privateEndpointName]]) {
    need(!protectedKeys.has(lc(type) + "/" + lc(name)), `new ${type} ${name} collides with a protected existing resource`);
  }
  const vnet = parseCidr(n.vnetAddressPrefix), apps = parseCidr(n.appsSubnetPrefix), pe = parseCidr(n.endpointSubnetPrefix);
  need(vnet && apps && pe, "network prefixes must be valid IPv4 network CIDRs");
  if (vnet && apps && pe) {
    need(RFC1918.some((r) => inside(vnet, r)), "network.vnetAddressPrefix must be private (RFC 1918) address space");
    need(inside(apps, vnet) && inside(pe, vnet), "both subnets must lie inside the virtual network");
    need(!overlaps(apps, pe), "the two subnets must not overlap");
    need(apps.bits <= 27, "the Container Apps subnet must be /27 or larger (workload-profiles minimum; cannot be resized later)");
    need(pe.bits <= 28 && pe.bits >= 24, "the private endpoint subnet must be between /28 and /24");
    need(vnet.bits >= 16, "the virtual network must not be larger than /16");
  }
  return problems;
}

// ------------------------------------------------------------------------------------------- what-if
export function expectedIds(p) {
  const rg = `/subscriptions/${p.subscriptionId}/resourceGroups/${p.resourceGroup}`;
  const kv = `${rg}/providers/Microsoft.KeyVault/vaults/${p.existing.keyVaultName}`;
  return {
    rg,
    registry: `${rg}/providers/Microsoft.ContainerRegistry/registries/${p.existing.registryName}`,
    vault: kv,
    secret: (n) => `${kv}/secrets/${n}`,
    webIdentity: `${rg}/providers/Microsoft.ManagedIdentity/userAssignedIdentities/${p.web.webIdentityName}`,
    webApp: `${rg}/providers/Microsoft.App/containerApps/${p.web.webAppName}`,
    workerIdentity: `${rg}/providers/Microsoft.ManagedIdentity/userAssignedIdentities/${p.worker.workerIdentityName}`,
    workerJob: `${rg}/providers/Microsoft.App/jobs/${p.worker.workerJobName}`,
    roleDef: (g) => `/subscriptions/${p.subscriptionId}/providers/Microsoft.Authorization/roleDefinitions/${g}`,
    postgres: `${rg}/providers/Microsoft.DBforPostgreSQL/flexibleServers/${p.existing.postgresServerName}`,
    vnet: `${rg}/providers/Microsoft.Network/virtualNetworks/${p.network?.vnetName}`,
    appsSubnet: `${rg}/providers/Microsoft.Network/virtualNetworks/${p.network?.vnetName}/subnets/snet-cbc-aca`,
    endpointSubnet: `${rg}/providers/Microsoft.Network/virtualNetworks/${p.network?.vnetName}/subnets/snet-cbc-pe`,
    dnsZone: `${rg}/providers/Microsoft.Network/privateDnsZones/privatelink.postgres.database.azure.com`,
    dnsLink: `${rg}/providers/Microsoft.Network/privateDnsZones/privatelink.postgres.database.azure.com/virtualNetworkLinks/${p.network?.vnetName}-link`,
    endpoint: `${rg}/providers/Microsoft.Network/privateEndpoints/${p.network?.privateEndpointName}`,
    endpointDns: `${rg}/providers/Microsoft.Network/privateEndpoints/${p.network?.privateEndpointName}/privateDnsZoneGroups/default`,
    newEnvironment: `${rg}/providers/Microsoft.App/managedEnvironments/${p.network?.environmentName}`,
    existingEnvironment: `${rg}/providers/Microsoft.App/managedEnvironments/${p.existing.environmentName}`,
  };
}

const roleScope = (id) => {
  const m = /^(.*)\/providers\/Microsoft\.Authorization\/roleAssignments\/[0-9a-f-]{36}$/i.exec(id ?? "");
  return m ? m[1] : null;
};
const envMap = (container) => new Map((container?.env ?? []).map((e) => [e.name, e]));
// Gate 008D hardening (lead review 6899949127): a role assignment is only acceptable for the INTENDED identity.
// The compiled Bicep (az bicep 0.48.1) emits exactly:
//   [reference(resourceId('Microsoft.ManagedIdentity/userAssignedIdentities', parameters('<param>')), '2023-01-31').principalId]
// with <param> = webIdentityName (web template) or workerIdentityName (worker template). A new identity's principal ID
// is unknown at what-if time, so the expression may appear unresolved. Accepted forms, all bound to ONE identity:
//   - that expression with parameters('<the component's own identity parameter>') - the same what-if must also
//     Create the identity under the profile name (checked separately), which binds the parameter value;
//   - the same expression with the identity name as a literal, or its full resource ID as a literal;
//   - a GUID, only when it equals a principal ID the operator supplied from authenticated evidence.
// Anything else - another identity, the other component's parameter, an arbitrary service principal, extra
// expression text, a missing value - fails closed.
export const COMPILED_PRINCIPAL = (param) =>
  `[reference(resourceId('Microsoft.ManagedIdentity/userAssignedIdentities', parameters('${param}')), '2023-01-31').principalId]`;
const escapeRe = (x) => x.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
export function principalBinding(value, { param, identityName, identityId, knownPrincipalId }) {
  if (typeof value !== "string" || value.length === 0) return "principalId is missing";
  if (GUID.test(value)) {
    if (!knownPrincipalId) return "principalId is a concrete GUID but no expected principal ID was supplied (--principal-id from authenticated evidence)";
    return value === knownPrincipalId ? null : "principalId " + value + " is not the intended identity's principal";
  }
  const head = "^\\[reference\\(";
  const tail = ", '2023-01-31'(?:, 'Full')?\\)\\.principalId\\]$";
  const forms = [
    new RegExp(head + "resourceId\\('Microsoft\\.ManagedIdentity/userAssignedIdentities', parameters\\('" + escapeRe(param) + "'\\)\\)" + tail),
    new RegExp(head + "resourceId\\('Microsoft\\.ManagedIdentity/userAssignedIdentities', '" + escapeRe(identityName) + "'\\)" + tail),
    new RegExp(head + "'" + escapeRe(identityId) + "'" + tail, "i"),
  ];
  return forms.some((re) => re.test(value)) ? null : "principalId does not reference the intended identity " + identityName + ": " + value.slice(0, 160);
}

// A new identity's clientId is unknown at what-if time: accept a GUID or an unresolved reference to that identity.
const identityRef = (v, identityName) => (typeof v === "string" && (GUID.test(v) || (v.startsWith("[") && v.includes(identityName))));

// ------------------------------------------------------------------------------------------- web cutover (Gate 020F)
// What-if `delta` lists property changes as a tree ({ path, propertyChangeType, children }). Flatten it to leaf
// paths joined with "." so every changed property can be checked against an explicit allowlist.
export function flattenDelta(delta, prefix = "") {
  const out = [];
  for (const d of Array.isArray(delta) ? delta : []) {
    const path = prefix ? prefix + "." + String(d?.path ?? "?") : String(d?.path ?? "?");
    if (Array.isArray(d?.children) && d.children.length > 0) out.push(...flattenDelta(d.children, path));
    else out.push({ path, type: d?.propertyChangeType, before: d?.before, after: d?.after });
  }
  return out;
}

// The only accepted what-if for the cutover: ONE Modify of the existing web app, whose property changes are limited to
// the public origin, the minimum replica count, the image digest and the custom domain binding. The predicted app must
// still pass every web-app invariant (identity, secrets, registry, environment, ingress, env allowlist) with the
// cutover origin and replica count. Nothing is created, deleted or changed elsewhere; the web identity must be
// present and unchanged, so no new identity or role assignment can ride along.
// The what-if envelope both update modes require: succeeded, no error, nothing it could not evaluate, informational
// diagnostics only, a changes array, and no secret-looking material anywhere in the document.
function updateEnvelopeProblems(result, need) {
  need(result?.status === "Succeeded", `what-if status is ${result?.status ?? "missing"}`);
  need(!result?.error, "what-if returned an error");
  need((result?.potentialChanges ?? []).length === 0, "what-if reported potential changes it could not evaluate");
  for (const d of result?.diagnostics ?? []) need(lc(d?.level) === "info", `what-if diagnostic ${d?.level ?? "?"} ${d?.code ?? ""}`.trim());
  need(Array.isArray(result?.changes), "what-if has no changes array");
  const text = JSON.stringify(result ?? {});
  for (const re of SECRETISH) need(!re.test(text), "what-if output contains secret-looking material; do not attach it anywhere");
}

// Gate 020M: the real shape of a what-if that MODIFIES the existing web app (captured 2026-12-18 for S9 step 4.3).
// Azure leaves reference() to the identity, registry and vault unresolved in a Modify, so values that are the same
// before and after show as a Modify from a literal to an expression; and properties Azure fills in with defaults,
// which the template does not state, show as a Delete. Each rule below accepts one such leaf only when its before
// value is the exact literal the expression resolves to (or the exact Azure default), so nothing real can change
// through it. The predicted app is still checked in full by checkWebApp, which accepts the same expressions.
const TRAFFIC_DEFAULT = JSON.stringify([{ latestRevision: true, weight: 100 }]);
export function webModifyShapeAllowed(p, ids, leaf, envNames) {
  const { path, type, before, after } = leaf;
  const exprOf = (v) => typeof v === "string" && v.startsWith("[") && v.endsWith("]");
  if (type === "Modify" && path === "properties.configuration.registries.0.server") {
    return before === `${p.existing.registryName}.azurecr.io` && exprOf(after) && serverOk(p, ids, after);
  }
  let m = /^properties\.configuration\.secrets\.(\d)\.keyVaultUrl$/.exec(path);
  if (type === "Modify" && m && WEB_SECRETS[Number(m[1])]) {
    const kvName = p.web[WEB_SECRETS[Number(m[1])].param];
    return before === `https://${p.existing.keyVaultName}.vault.azure.net/secrets/${kvName}` && exprOf(after) && kvUrlOk(p, ids, after, kvName);
  }
  m = /^properties\.template\.containers\.0\.env\.(\d+)\.value$/.exec(path);
  if (type === "Modify" && m && envNames[Number(m[1])] === "AZURE_CLIENT_ID") {
    return GUID.test(String(before ?? "")) && lc(after) === lc(`[reference('${ids.webIdentity}', '2023-01-31').clientId]`);
  }
  if (type === "Delete" && path === "properties.configuration.ingress.traffic") return JSON.stringify(before) === TRAFFIC_DEFAULT;
  if (type === "Delete" && path === "properties.configuration.maxInactiveRevisions") return before === 100;
  if (type === "Delete" && path === "properties.workloadProfileName") return before === "Consumption";
  if (type === "Delete" && path === "properties.runningStatus") return typeof before === "string";
  return false;
}

// Gate 020M: the web app's four existing role assignments, restated by the template, show as a Modify whose only
// change is principalId from the live GUID to the unresolved reference to the web identity. Accept exactly that,
// and only for the four expected assignments, when the live GUID equals --principal-id (the web identity's
// principal ID from read-only `az identity show`). Azure cannot change a role assignment's principal in place.
function webRoleRefreshProblems(p, ids, c, principalId) {
  const problems = [];
  const need = (cond, msg) => { if (!cond) problems.push(msg); };
  const id = c?.resourceId;
  const scope = roleScope(id);
  const expected = [[ids.registry, ROLE.acrPull], [ids.secret(p.web.oidcStateSecretName), ROLE.kvSecretsUser],
    [ids.secret(p.web.oidcClientKeySecretName), ROLE.kvSecretsUser], [ids.secret(p.web.oidcClientCertSecretName), ROLE.kvSecretsUser]];
  const bp = c?.before?.properties ?? {};
  const ap = c?.after?.properties ?? {};
  const match = scope && expected.find(([s, r]) => lc(s) === lc(scope) && lc(bp.roleDefinitionId) === lc(ids.roleDef(r)));
  need(Boolean(match), `Modify of an unexpected role assignment: ${id}`);
  if (!match) return problems;
  need(lc(ap.roleDefinitionId) === lc(bp.roleDefinitionId), `role assignment at ${scope} would change its role`);
  need(typeof principalId === "string" && GUID.test(principalId), `role assignment at ${scope} shows a principalId Modify; pass --principal-id (the web identity's principal ID from read-only az identity show) to prove it is unchanged`);
  need(bp.principalId === principalId, `role assignment at ${scope} is held by ${bp.principalId ?? "nobody"}, not the web identity ${principalId ?? "(not supplied)"}`);
  const why = principalBinding(ap.principalId, { param: "webIdentityName", identityName: p.web.webIdentityName, identityId: ids.webIdentity });
  need(why === null, `role assignment at ${scope}: ${why}`);
  need(!Object.hasOwn(ap, "principalType") || ap.principalType === "ServicePrincipal", `role assignment at ${scope} must target the managed identity (ServicePrincipal)`);
  need(Array.isArray(c?.delta), `role assignment at ${scope} has no delta to check`);
  for (const leaf of flattenDelta(c?.delta)) {
    const ok = (leaf.path === "properties.principalId" && leaf.type === "Modify" && leaf.before === principalId) ||
      (leaf.path === "properties.principalType" && leaf.type === "NoEffect");
    need(ok, `role assignment at ${scope}: property change not allowed: ${leaf.type ?? "?"} ${leaf.path}`);
  }
  return problems;
}

export function checkWebCutover(p, result, { enabled, imageDigest, compiledOk, principalId }) {
  const problems = [];
  const need = (cond, msg) => { if (!cond) problems.push(msg); };
  need(p.cutover && typeof p.cutover === "object", "the profile has no cutover section");
  if (!p.cutover) return problems;
  need(enabled === true, "web-cutover is only defined with --enabled true");
  need(DIGEST.test(imageDigest ?? ""), "an approved image digest (64 lowercase hex) is required");
  updateEnvelopeProblems(result, need);

  const ids = expectedIds(p);
  const cut = p.cutover;
  const changes = Array.isArray(result?.changes) ? result.changes : [];
  const seen = new Set();
  let web = null, identity = null;
  for (const c of changes) {
    const id = c?.resourceId;
    need(!seen.has(lc(id)), `duplicate change for one resource ID: ${id}`);
    seen.add(lc(id));
    need(typeof id === "string" && lc(id).startsWith(lc(ids.rg) + "/"), `change outside ${p.resourceGroup}: ${id ?? "(no id)"}`);
    if (lc(id) === lc(ids.webApp)) { web = c; continue; }
    if (lc(id) === lc(ids.webIdentity)) identity = c;
    if (c?.changeType === "Modify" && roleScope(id)) { problems.push(...webRoleRefreshProblems(p, ids, c, principalId)); continue; }
    need(["NoChange", "Ignore"].includes(c?.changeType), `${c?.changeType ?? "unknown"} is not allowed in the cutover (only a Modify of ${p.web.webAppName}): ${id}`);
  }
  need(identity && ["NoChange", "Ignore"].includes(identity.changeType), "the web identity " + p.web.webIdentityName + " must be present and unchanged");
  need(web?.changeType === "Modify", `the web app ${p.web.webAppName} must be a Modify of the existing app, found ${web?.changeType ?? "no entry for it"}`);
  if (web?.changeType !== "Modify") return problems;

  // Every invariant of the original deployment, with the cutover origin and replica count.
  const target = structuredClone(p);
  target.web.publicOrigin = cut.publicOrigin;
  target.web.minReplicas = cut.minReplicas;
  problems.push(...checkWebApp(target, ids, web.after, imageDigest, compiledOk));

  // The custom domain binding: exactly the profile's hostname, Disabled until a certificate is named, then SniEnabled
  // on that certificate in the web app's own environment.
  const domains = web.after?.properties?.configuration?.ingress?.customDomains;
  need(Array.isArray(domains) && domains.length === 1, "exactly one custom domain binding");
  const dom = (Array.isArray(domains) ? domains[0] : null) ?? {};
  need(dom.name === cut.customDomainName, "the custom domain must be " + cut.customDomainName);
  if (cut.customDomainCertificateName === "") {
    need(dom.bindingType === "Disabled" && !dom.certificateId, "without a certificate name the binding must be Disabled with no certificate");
  } else {
    need(dom.bindingType === "SniEnabled", "with a certificate the binding must be SniEnabled");
    need(lc(dom.certificateId) === lc(`${ids.newEnvironment}/managedCertificates/${cut.customDomainCertificateName}`),
      "the certificate must be " + cut.customDomainCertificateName + " in " + p.network.environmentName);
  }

  // Gate 020L: the live binding, read from the what-if's `before`, must survive the deployment. Once a managed
  // certificate is bound outside the template, a deployment with an empty certificate name would set the binding
  // back to Disabled and stop HTTPS on the domain. Fail closed when `before` is missing.
  const before = web.before;
  need(before && typeof before === "object", "the web app Modify has no before state, so the live custom domain binding cannot be checked");
  const liveDomains = before?.properties?.configuration?.ingress?.customDomains ?? [];
  need(Array.isArray(liveDomains), "the live custom domain list cannot be read");
  for (const ld of Array.isArray(liveDomains) ? liveDomains : []) {
    if (ld?.name !== cut.customDomainName) { problems.push(`the live app has a binding for ${ld?.name ?? "(no name)"} that this deployment would remove`); continue; }
    if (!ld.certificateId) continue;
    const liveCert = String(ld.certificateId).split("/").pop();
    if (cut.customDomainCertificateName === "") {
      problems.push(`the live app serves ${cut.customDomainName} with certificate ${liveCert}; set cutover.customDomainCertificateName to it in the profile, or this deployment removes the certificate binding`);
    } else if (lc(ld.certificateId) !== lc(`${ids.newEnvironment}/managedCertificates/${cut.customDomainCertificateName}`)) {
      problems.push(`this deployment would switch the certificate for ${cut.customDomainName} from ${liveCert} to ${cut.customDomainCertificateName}`);
    }
  }

  // Property-level allowlist over the what-if delta. NoEffect entries are what-if noise and change nothing.
  need(Array.isArray(web.delta), "the web app Modify has no delta to check");
  const env = envMap((web.after?.properties?.template?.containers ?? [])[0]);
  const envNames = ((web.after?.properties?.template?.containers ?? [])[0]?.env ?? []).map((e) => e?.name);
  const allowed = (path, type, leaf) => {
    if (type === "NoEffect") return true;
    if (webModifyShapeAllowed(p, ids, leaf, envNames)) return true;
    if (path === "properties.template.scale.minReplicas") return ["Modify", "Create"].includes(type);
    if (path === "properties.template.containers.0.image") return type === "Modify";
    const m = /^properties\.template\.containers\.0\.env\.(\d+)\.value$/.exec(path);
    if (m) return type === "Modify" && envNames[Number(m[1])] === "CBC_AZURE_PUBLIC_ORIGIN";
    if (/^properties\.configuration\.ingress\.customDomains(?:\.\d+)?(?:\.(?:name|bindingType|certificateId))?$/.test(path)) return ["Modify", "Create"].includes(type);
    return false;
  };
  for (const leaf of flattenDelta(web.delta)) need(allowed(leaf.path, leaf.type, leaf), `property change not allowed in the cutover: ${leaf.type ?? "?"} ${leaf.path}`);
  need(env.get("CBC_AZURE_PUBLIC_ORIGIN")?.value === cut.publicOrigin, "the predicted public origin must be " + cut.publicOrigin);
  return problems;
}

// ------------------------------------------------------------------------------- web rollback (Gate 020K)
// The only accepted what-if for undoing the cutover: ONE Modify of the existing web app that returns it to the profile's
// `web` section (default-domain origin and its minReplicas) and removes the custom domain binding. The predicted app
// must pass every original web-app invariant; the web identity must be present and unchanged; nothing is created,
// deleted or changed elsewhere. The delta may change only the origin value, minReplicas, the image digest, and remove
// the custom domain binding. The managed certificate is an environment resource and is not touched.
export function checkWebRollback(p, result, { enabled, imageDigest, compiledOk, principalId }) {
  const problems = [];
  const need = (cond, msg) => { if (!cond) problems.push(msg); };
  need(enabled === true, "web-rollback is only defined with --enabled true");
  need(DIGEST.test(imageDigest ?? ""), "an approved image digest (64 lowercase hex) is required");
  updateEnvelopeProblems(result, need);

  const ids = expectedIds(p);
  const changes = Array.isArray(result?.changes) ? result.changes : [];
  const seen = new Set();
  let web = null, identity = null;
  for (const c of changes) {
    const id = c?.resourceId;
    need(!seen.has(lc(id)), `duplicate change for one resource ID: ${id}`);
    seen.add(lc(id));
    need(typeof id === "string" && lc(id).startsWith(lc(ids.rg) + "/"), `change outside ${p.resourceGroup}: ${id ?? "(no id)"}`);
    if (lc(id) === lc(ids.webApp)) { web = c; continue; }
    if (lc(id) === lc(ids.webIdentity)) identity = c;
    if (c?.changeType === "Modify" && roleScope(id)) { problems.push(...webRoleRefreshProblems(p, ids, c, principalId)); continue; }
    need(["NoChange", "Ignore"].includes(c?.changeType), `${c?.changeType ?? "unknown"} is not allowed in the rollback (only a Modify of ${p.web.webAppName}): ${id}`);
  }
  need(identity && ["NoChange", "Ignore"].includes(identity.changeType), "the web identity " + p.web.webIdentityName + " must be present and unchanged");
  need(web?.changeType === "Modify", `the web app ${p.web.webAppName} must be a Modify of the existing app, found ${web?.changeType ?? "no entry for it"}`);
  if (web?.changeType !== "Modify") return problems;

  // Every invariant of the original default-domain deployment, unchanged.
  problems.push(...checkWebApp(p, ids, web.after, imageDigest, compiledOk));
  const domains = web.after?.properties?.configuration?.ingress?.customDomains;
  need(domains === undefined || domains === null || (Array.isArray(domains) && domains.length === 0), "after the rollback the web app must have no custom domain binding");

  need(Array.isArray(web.delta), "the web app Modify has no delta to check");
  const envNames = ((web.after?.properties?.template?.containers ?? [])[0]?.env ?? []).map((e) => e?.name);
  const env = envMap((web.after?.properties?.template?.containers ?? [])[0]);
  const allowed = (path, type, leaf) => {
    if (type === "NoEffect") return true;
    if (webModifyShapeAllowed(p, ids, leaf, envNames)) return true;
    if (path === "properties.template.scale.minReplicas") return type === "Modify";
    if (path === "properties.template.containers.0.image") return type === "Modify";
    const m = /^properties\.template\.containers\.0\.env\.(\d+)\.value$/.exec(path);
    if (m) return type === "Modify" && envNames[Number(m[1])] === "CBC_AZURE_PUBLIC_ORIGIN";
    if (/^properties\.configuration\.ingress\.customDomains(?:\.\d+)?(?:\.(?:name|bindingType|certificateId))?$/.test(path)) return ["Delete", "Modify"].includes(type);
    return false;
  };
  for (const leaf of flattenDelta(web.delta)) need(allowed(leaf.path, leaf.type, leaf), `property change not allowed in the rollback: ${leaf.type ?? "?"} ${leaf.path}`);
  need(env.get("CBC_AZURE_PUBLIC_ORIGIN")?.value === p.web.publicOrigin, "the predicted public origin must be the default domain " + p.web.publicOrigin);
  return problems;
}

// ------------------------------------------------------------------------------- worker job updates (Gates 020H, 021C)
// Shared by worker-image-update and worker-settings-update: ONE Modify of the existing job, the worker identity present
// and unchanged, every other entry (role assignments included) NoChange or Ignore, the predicted job passing every job
// invariant, and the activation's schema-evidence tag kept. Returns the job change, or null when it is not a Modify.
function workerJobModify(p, result, need, problems, what, { imageDigest, compiledOk }) {
  updateEnvelopeProblems(result, need);
  const ids = expectedIds(p);
  const changes = Array.isArray(result?.changes) ? result.changes : [];
  const seen = new Set();
  let job = null, identity = null;
  for (const c of changes) {
    const id = c?.resourceId;
    need(!seen.has(lc(id)), `duplicate change for one resource ID: ${id}`);
    seen.add(lc(id));
    need(typeof id === "string" && lc(id).startsWith(lc(ids.rg) + "/"), `change outside ${p.resourceGroup}: ${id ?? "(no id)"}`);
    if (lc(id) === lc(ids.workerJob)) { job = c; continue; }
    if (lc(id) === lc(ids.workerIdentity)) identity = c;
    need(["NoChange", "Ignore"].includes(c?.changeType), `${c?.changeType ?? "unknown"} is not allowed in a ${what} (only a Modify of ${p.worker.workerJobName}): ${id}`);
  }
  need(identity && ["NoChange", "Ignore"].includes(identity.changeType), "the worker identity " + p.worker.workerIdentityName + " must be present and unchanged");
  need(job?.changeType === "Modify", `the worker job ${p.worker.workerJobName} must be a Modify of the existing job, found ${job?.changeType ?? "no entry for it"}`);
  if (job?.changeType !== "Modify") return null;

  problems.push(...checkWorkerJob(p, ids, job.after, imageDigest, compiledOk));
  need(DIGEST.test(String(job.after?.tags?.schemaEvidenceSha256 ?? "")), "the job must keep the schemaEvidenceSha256 tag from its activation");
  need(Array.isArray(job.delta), "the worker job Modify has no delta to check");
  return job;
}

// Gate 020H: the only accepted what-if for redeploying the already activated worker job with a new image. The delta
// allowlist means the tag, schedule, caps, settings, secrets and environment cannot change here. A new schedule or new
// worker settings go through worker-settings-update; new schema or new caps through the full worker stage.
export function checkWorkerImageUpdate(p, result, { enabled, imageDigest, compiledOk }) {
  const problems = [];
  const need = (cond, msg) => { if (!cond) problems.push(msg); };
  need(enabled === true, "worker-image-update is only defined with --enabled true");
  need(DIGEST.test(imageDigest ?? ""), "an approved image digest (64 lowercase hex) is required");
  const job = workerJobModify(p, result, need, problems, "worker image update", { imageDigest, compiledOk });
  if (!job) return problems;

  // Property-level allowlist: the image and nothing else. NoEffect entries are what-if noise and change nothing.
  const leaves = flattenDelta(job.delta);
  for (const leaf of leaves) {
    need(leaf.type === "NoEffect" || (leaf.path === "properties.template.containers.0.image" && leaf.type === "Modify"),
      `property change not allowed in a worker image update: ${leaf.type ?? "?"} ${leaf.path}`);
  }
  need(leaves.some((l) => l.path === "properties.template.containers.0.image" && l.type === "Modify"), "the delta does not change the image; there is nothing to update");
  return problems;
}

// Gate 021C: the only accepted what-if for changing the existing worker job's schedule and its batch, concurrency and
// per-scan work settings (CBC_WORKER_BATCH_SIZE, CBC_WORKER_CONCURRENCY, CBC_WORKER_MAX_WORK_MS), optionally with a
// new image in the same apply. Allowed property changes: the cron expression (Modify), the image (Modify), and those
// three variables only (Create of the item or Modify of its value, identified by name in the predicted job). Every
// value must equal the profile, through the same job invariants as any other worker apply. Caps, secrets, the
// evidence tag, other variables, parallelism, timeout and retries cannot change here.
export function checkWorkerSettingsUpdate(p, result, { enabled, imageDigest, compiledOk }) {
  const problems = [];
  const need = (cond, msg) => { if (!cond) problems.push(msg); };
  need(enabled === true, "worker-settings-update is only defined with --enabled true");
  need(DIGEST.test(imageDigest ?? ""), "the image digest the job will run (64 lowercase hex) is required, even if unchanged");
  const job = workerJobModify(p, result, need, problems, "worker settings update", { imageDigest, compiledOk });
  if (!job) return problems;

  const envNames = ((job.after?.properties?.template?.containers ?? [])[0]?.env ?? []).map((e) => e?.name);
  const settingsLeaf = (leaf) => {
    const m = /^properties\.template\.containers\.0\.env\.(\d+)(\.value)?$/.exec(leaf.path);
    if (!m || !Object.hasOwn(WORKER_SETTINGS_ENV, String(envNames[Number(m[1])]))) return false;
    return m[2] ? leaf.type === "Modify" : leaf.type === "Create";
  };
  const CRON = "properties.configuration.scheduleTriggerConfig.cronExpression", IMAGE = "properties.template.containers.0.image";
  const leaves = flattenDelta(job.delta);
  for (const leaf of leaves) {
    need(leaf.type === "NoEffect" || ([CRON, IMAGE].includes(leaf.path) && leaf.type === "Modify") || settingsLeaf(leaf),
      `property change not allowed in a worker settings update: ${leaf.type ?? "?"} ${leaf.path}`);
  }
  need(leaves.some((l) => (l.path === CRON && l.type === "Modify") || settingsLeaf(l)),
    "the delta changes neither the schedule nor a worker setting; use worker-image-update for an image-only change");
  return problems;
}

export function checkWhatIf(p, result, { component, enabled, imageDigest, principalId, schemaEvidence, liveTarget, compiledTemplate, schemaMaxAgeHours = 24, now = Date.now() }) {
  if (component === "web-cutover") {
    const problems = validateProfile(p, { requireComplete: true });
    if (p?.cutover === undefined) problems.push("the profile has no cutover section");
    let compiledOk = false;
    if (compiledTemplate !== undefined) {
      const cp = checkCompiledWebApp(compiledTemplate);
      for (const x of cp) problems.push("compiled template: " + x);
      compiledOk = cp.length === 0;
    }
    if (principalId !== undefined && principalId !== null && !GUID.test(String(principalId))) problems.push("--principal-id must be a lowercase GUID (the web identity's principal ID)");
    if (problems.length) return { problems, summary: [] };
    return { problems: checkWebCutover(p, result, { enabled, imageDigest, compiledOk, principalId }), summary: (result?.changes ?? []).map((c) => `${c?.changeType} ${c?.resourceId}`) };
  }
  if (component === "web-rollback") {
    const problems = validateProfile(p, { requireComplete: true });
    let compiledOk = false;
    if (compiledTemplate !== undefined) {
      const cp = checkCompiledWebApp(compiledTemplate);
      for (const x of cp) problems.push("compiled template: " + x);
      compiledOk = cp.length === 0;
    }
    if (principalId !== undefined && principalId !== null && !GUID.test(String(principalId))) problems.push("--principal-id must be a lowercase GUID (the web identity's principal ID)");
    if (schemaEvidence !== undefined || liveTarget !== undefined) problems.push("schema and live-target evidence are not used by web-rollback");
    if (problems.length) return { problems, summary: [] };
    return { problems: checkWebRollback(p, result, { enabled, imageDigest, compiledOk, principalId }), summary: (result?.changes ?? []).map((c) => `${c?.changeType} ${c?.resourceId}`) };
  }
  if (component === "worker-image-update" || component === "worker-settings-update") {
    const problems = validateProfile(p, { requireComplete: true });
    let compiledOk = false;
    if (compiledTemplate !== undefined) {
      const cp = checkCompiledWorkerJob(compiledTemplate);
      for (const x of cp) problems.push("compiled template: " + x);
      compiledOk = cp.length === 0;
    }
    if (principalId !== undefined && principalId !== null) problems.push(`--principal-id is not used by ${component} (no role assignment may change)`);
    if (schemaEvidence !== undefined || liveTarget !== undefined) problems.push(`schema and live-target evidence belong to the worker activation, not ${component}; the job's existing evidence tag must stay unchanged`);
    if (problems.length) return { problems, summary: [] };
    const check = component === "worker-image-update" ? checkWorkerImageUpdate : checkWorkerSettingsUpdate;
    return { problems: check(p, result, { enabled, imageDigest, compiledOk }), summary: (result?.changes ?? []).map((c) => `${c?.changeType} ${c?.resourceId}`) };
  }
  const problems = [];
  const need = (cond, msg) => { if (!cond) problems.push(msg); };
  // Gate 020A step 5: real what-if masks secret names and omits principalType. Those fields may then be proven only
  // from the component's compiled template, and only when it passes its compiled check in full.
  let compiledOk = false;
  if (compiledTemplate !== undefined) {
    const compiledCheck = { web: checkCompiledWebApp, worker: checkCompiledWorkerJob }[component];
    need(Boolean(compiledCheck), "--compiled-template is only defined for the web and worker components");
    const cp = compiledCheck ? compiledCheck(compiledTemplate) : [];
    for (const x of cp) need(false, "compiled template: " + x);
    compiledOk = Boolean(compiledCheck) && cp.length === 0;
  }
  // Network and identity-only stages run BEFORE publicOrigin and the OIDC values exist; they still need real subscription and tenant IDs.
  const early = component === "network" || component === "worker-identity";
  problems.push(...validateProfile(p, { requireComplete: !early }));
  if (early) for (const k of ["subscriptionId", "tenantId"]) need(GUID.test(String(p?.[k] ?? "")), `${k} must be a real GUID before the ${component} stage`);
  if (problems.length) return { problems, summary: [] };
  need(["web", "worker", "worker-identity", "network"].includes(component), "component must be web, worker, worker-identity or network");
  need(typeof enabled === "boolean", "enabled must be true or false");
  if (enabled && component !== "network" && component !== "worker-identity") need(DIGEST.test(imageDigest ?? ""), "an approved image digest (64 lowercase hex) is required when enabled");

  need(result?.status === "Succeeded", `what-if status is ${result?.status ?? "missing"}`);
  need(!result?.error, "what-if returned an error");
  need((result?.potentialChanges ?? []).length === 0, "what-if reported potential changes it could not evaluate");
  for (const d of result?.diagnostics ?? []) need(lc(d?.level) === "info", `what-if diagnostic ${d?.level ?? "?"} ${d?.code ?? ""}`.trim());
  const changes = Array.isArray(result?.changes) ? result.changes : [];
  need(Array.isArray(result?.changes), "what-if has no changes array");
  const text = JSON.stringify(result ?? {});
  for (const re of SECRETISH) need(!re.test(text), "what-if output contains secret-looking material; do not attach it anywhere");

  const ids = expectedIds(p);
  const protectedKeys = new Set(p.protectedExisting.map((r) => lc(r.type) + "/" + lc(r.name)));
  const keyOf = (id) => { const m = /\/providers\/([^/]+\/[^/]+)\/([^/]+)$/i.exec(id ?? ""); return m ? lc(m[1]) + "/" + lc(m[2]) : ""; };

  // what may be created, keyed by lower-case resource id (role assignments by scope + role)
  const want = new Map();
  const roleWant = [];
  if (enabled && component === "web") {
    want.set(lc(ids.webIdentity), "identity");
    want.set(lc(ids.webApp), "web");
    roleWant.push([ids.registry, ROLE.acrPull], [ids.secret(p.web.oidcStateSecretName), ROLE.kvSecretsUser],
      [ids.secret(p.web.oidcClientKeySecretName), ROLE.kvSecretsUser], [ids.secret(p.web.oidcClientCertSecretName), ROLE.kvSecretsUser]);
  }
  if (enabled && component === "network") {
    want.set(lc(ids.vnet), "vnet");
    want.set(lc(ids.dnsZone), "dnsZone");
    want.set(lc(ids.dnsLink), "dnsLink");
    want.set(lc(ids.endpoint), "endpoint");
    want.set(lc(ids.endpointDns), "endpointDns");
    want.set(lc(ids.newEnvironment), "environment");
  }
  // Gate 008F: the worker identity is provisioned on its own (component worker-identity) BEFORE the database role is
  // mapped; the scheduled job deployment must find it already present and may not create it.
  if (enabled && component === "worker-identity") want.set(lc(ids.workerIdentity), "identity");
  if (enabled && component === "worker") {
    want.set(lc(ids.workerJob), "job");
    roleWant.push([ids.registry, ROLE.acrPull], [ids.secret(p.worker.webRiskSecretName), ROLE.kvSecretsUser]);
  }

  // Gate 008F follow-up: activating the scheduled worker requires RECORDED successful verify-schema-011.sql output, not an attestation.
  let evidenceSha = null;
  if (enabled && component === "worker") {
    need(Buffer.isBuffer(schemaEvidence), "schema evidence (recorded verify-schema-011.sql output, --schema-evidence) is required before the scheduled worker may be activated");
    if (Buffer.isBuffer(schemaEvidence)) {
      const ev = checkSchemaEvidence(schemaEvidence, { database: p.database.name, maxAgeHours: schemaMaxAgeHours, now });
      for (const x of ev.problems) need(false, "schema evidence: " + x);
      evidenceSha = ev.sha256;
    }
    // Operational verification: authenticated server identity, worker mapping and database isolation, bound to the schema evidence.
    need(Buffer.isBuffer(liveTarget), "live-target evidence (verify-live-target.ps1 output, --live-target-evidence) is required before the scheduled worker may be activated");
    need(typeof principalId === "string" && GUID.test(principalId), "--principal-id (the worker identity's principal ID) is required to check the database mapping");
    if (Buffer.isBuffer(liveTarget)) {
      const lt = checkLiveTargetEvidence(liveTarget, { profile: p, schemaEvidence, workerPrincipalId: principalId, maxAgeHours: schemaMaxAgeHours, now });
      for (const x of lt.problems) need(false, "live target: " + x);
    }
  }
  const seen = new Set();
  const roleSeen = [];
  const workerIdentityChange = changes.find((c) => lc(c?.resourceId) === lc(ids.workerIdentity));
  if (enabled && component === "worker") {
    need(Boolean(workerIdentityChange) && ["NoChange", "Ignore"].includes(workerIdentityChange.changeType),
      "the worker identity must already exist unchanged (provision it with component worker-identity, map cbc_worker, verify migration 011) before the scheduled job is deployed; found " + (workerIdentityChange?.changeType ?? "no entry for it"));
  }
  const allIds = new Set();
  const binding = component === "worker"
    ? { param: "workerIdentityName", identityName: p.worker.workerIdentityName, identityId: ids.workerIdentity, knownPrincipalId: principalId }
    : { param: "webIdentityName", identityName: p.web.webIdentityName, identityId: ids.webIdentity, knownPrincipalId: principalId };
  if (principalId !== undefined && principalId !== null) need(GUID.test(principalId), "a supplied principal ID must be a lowercase GUID");
  for (const c of changes) {
    const id = c?.resourceId;
    need(!allIds.has(lc(id)), `duplicate change for one resource ID: ${id}`);
    allIds.add(lc(id));
    need(typeof id === "string" && lc(id).startsWith(lc(ids.rg) + "/"), `change outside ${p.resourceGroup}: ${id ?? "(no id)"}`);
    if (["NoChange", "Ignore"].includes(c?.changeType)) continue;
    need(c?.changeType === "Create", `${c?.changeType ?? "unknown"} is never allowed for a clean-start provisioning: ${id}`);
    if (c?.changeType !== "Create") continue;
    need(!protectedKeys.has(keyOf(id)), `protected existing resource would be created/overwritten: ${id}`);
    const scope = roleScope(id);
    if (scope) {
      const def = String(c?.after?.properties?.roleDefinitionId ?? "");
      const match = roleWant.find(([s, r]) => lc(s) === lc(scope) && lc(def) === lc(ids.roleDef(r)));
      need(Boolean(match), `unexpected role assignment at ${scope} (${def.split("/").pop() || "no role"}); only the exact registry and named secrets are allowed`);
      const rp = c?.after?.properties ?? {};
      if (Object.hasOwn(rp, "principalType")) need(rp.principalType === "ServicePrincipal", `role assignment at ${scope} must target the managed identity (ServicePrincipal)`);
      else need(compiledOk, `role assignment at ${scope} has no principalType in the what-if; pass --compiled-template (az bicep build of the component's template at the same commit) to prove ServicePrincipal`);
      const why = principalBinding(c?.after?.properties?.principalId, binding);
      need(why === null, `role assignment at ${scope}: ${why}`);
      if (match) roleSeen.push(match);
      continue;
    }
    const kind = want.get(lc(id));
    need(Boolean(kind), `unexpected Create: ${id}`);
    if (!kind) continue;
    seen.add(lc(id));
    if (kind === "web") problems.push(...checkWebApp(p, ids, c.after, imageDigest, compiledOk));
    if (kind === "job") { problems.push(...checkWorkerJob(p, ids, c.after, imageDigest, compiledOk)); need(evidenceSha !== null && c?.after?.tags?.schemaEvidenceSha256 === evidenceSha, "the job's schemaEvidenceSha256 tag must equal the SHA-256 of the validated schema evidence file"); }
    if (component === "network") problems.push(...checkNetworkResource(kind, p, ids, c.after));
  }
  if (enabled && component === "worker-identity" && workerIdentityChange && ["NoChange", "Ignore"].includes(workerIdentityChange.changeType)) seen.add(lc(ids.workerIdentity)); // idempotent re-run
  for (const id of want.keys()) need(seen.has(id), `expected Create missing: ${id}`);
  for (const r of roleWant) need(roleSeen.filter((x) => x === r).length === 1, `expected exactly one role assignment ${r[1]} at ${r[0]}`);
  return { problems, summary: changes.map((c) => `${c?.changeType} ${c?.resourceId}`) };
}

// what-if leaves reference() to the existing registry and vault unresolved. Accept the literal value or exactly the
// expression for the profile's own registry and vault (resource IDs compare case-insensitively, as in Azure).
const loginServerExpr = (ids) => `reference('${ids.registry}', '2023-07-01').loginServer`;
const serverOk = (p, ids, v) => v === `${p.existing.registryName}.azurecr.io` || lc(v) === lc(`[${loginServerExpr(ids)}]`);
const imageOk = (p, ids, v, repo, digest) => v === `${p.existing.registryName}.azurecr.io/${repo}@sha256:${digest}` ||
  (DIGEST.test(digest ?? "") && lc(v) === lc(`[format('{0}/${repo}@sha256:{1}', ${loginServerExpr(ids)}, '${digest}')]`));
const kvUrlOk = (p, ids, v, secretName) => v === `https://${p.existing.keyVaultName}.vault.azure.net/secrets/${secretName}` ||
  lc(v) === lc(`[format('{0}secrets/{1}', reference('${ids.vault}', '2023-07-01').vaultUri, '${secretName}')]`);
const MASK_NOTE = " (masked in the what-if; pass --compiled-template to prove it from the compiled template)";

function checkWebApp(p, ids, after, digest, compiledWebOk = false) {
  const problems = [];
  const need = (cond, msg) => { if (!cond) problems.push("web app: " + msg); };
  const props = after?.properties ?? {};
  const cfg = props.configuration ?? {};
  const ua = Object.keys(after?.identity?.userAssignedIdentities ?? {});
  const masked = (v) => v === MASKED;
  const maskNote = MASK_NOTE;
  need(after?.identity?.type === "UserAssigned" && ua.length === 1 && lc(ua[0]) === lc(ids.webIdentity), "only the new web identity may be assigned");
  need(cfg.ingress?.external === true && cfg.ingress?.allowInsecure === false && cfg.ingress?.targetPort === 3000, "ingress must be external HTTPS-only on 3000");
  need(cfg.activeRevisionsMode === "Single", "activeRevisionsMode must be Single");
  need(lc(props.managedEnvironmentId) === lc(ids.newEnvironment), "must run in the NEW private-network environment " + p.network.environmentName + ", never the existing one");
  const regs = cfg.registries ?? [];
  need(regs.length === 1 && serverOk(p, ids, regs[0].server) && lc(regs[0].identity) === lc(ids.webIdentity) && !regs[0].passwordSecretRef, "registry pull must use the web identity on the existing registry");
  // Secrets are checked by position, in template order; each must be a Key Vault reference to its own named secret.
  const secrets = cfg.secrets ?? [];
  need(secrets.length === WEB_SECRETS.length, "exactly three Key Vault secret references");
  WEB_SECRETS.forEach((w, i) => {
    const s = secrets[i] ?? {};
    const kvName = p.web[w.param];
    need(s.name === w.name || (masked(s.name) && compiledWebOk), `secret ${i + 1} must be ${w.name}` + (masked(s.name) && !compiledWebOk ? maskNote : ", found " + s.name));
    need(!("value" in s), "secret " + w.name + " must be a Key Vault reference, never an inline value");
    need(kvUrlOk(p, ids, s.keyVaultUrl, kvName), "secret " + w.name + " must reference its named secret " + kvName + " only");
    need(lc(s.identity) === lc(ids.webIdentity), "secret " + w.name + " must resolve with the web identity");
  });
  const containers = props.template?.containers ?? [];
  need(containers.length === 1, "exactly one container");
  const c = containers[0] ?? {};
  need(imageOk(p, ids, c.image, "cbc-azure-web", digest), "image must be the approved cbc-azure-web digest");
  const env = envMap(c);
  const expected = {
    CBC_AZURE_ONLY_MODE: "1", CBC_AZURE_PUBLIC_ORIGIN: p.web.publicOrigin, CBC_AZURE_OIDC_ISSUER: p.web.oidcIssuer,
    CBC_AZURE_OIDC_CLIENT_ID: p.web.oidcClientId, CBC_AZURE_OIDC_STATE_ACTIVE_KID: p.web.oidcStateActiveKid,
    CBC_DATABASE_URL: `postgres://${p.database.webRole}@${p.database.host}:5432/${p.database.name}`, CBC_DATABASE_AUTH: "entra",
    PORT: "3000", HOSTNAME: "0.0.0.0",
  };
  const allowed = new Set([...Object.keys(expected), ...WEB_SECRETS.map((w) => w.env), "AZURE_CLIENT_ID"]);
  for (const name of env.keys()) {
    need(allowed.has(name), "unexpected environment variable " + name);
    need(!FORBIDDEN_ENV.test(name), "legacy or paid-provider credential variable " + name);
  }
  for (const [k, v] of Object.entries(expected)) need(env.get(k)?.value === v && !env.get(k)?.secretRef, `${k} must be ${v}`);
  for (const w of WEB_SECRETS) {
    const e = env.get(w.env) ?? {};
    need((e.secretRef === w.name || (masked(e.secretRef) && compiledWebOk)) && !("value" in e), `${w.env} must come from secret ${w.name}` + (masked(e.secretRef) && !compiledWebOk ? maskNote : ""));
  }
  need(identityRef(env.get("AZURE_CLIENT_ID")?.value, p.web.webIdentityName), "AZURE_CLIENT_ID must be the web identity's client ID");
  const scale = props.template?.scale ?? {};
  need(scale.minReplicas === p.web.minReplicas && scale.maxReplicas === 1, "scale must be min " + p.web.minReplicas + " / max 1");
  return problems;
}

function checkWorkerJob(p, ids, after, digest, compiledOk = false) {
  const problems = [];
  const need = (cond, msg) => { if (!cond) problems.push("worker job: " + msg); };
  const props = after?.properties ?? {};
  const cfg = props.configuration ?? {};
  const ua = Object.keys(after?.identity?.userAssignedIdentities ?? {});
  need(after?.identity?.type === "UserAssigned" && ua.length === 1 && lc(ua[0]) === lc(ids.workerIdentity), "only the worker identity may be assigned");
  need(!("ingress" in cfg), "a job has no ingress");
  need(lc(props.environmentId) === lc(ids.newEnvironment), "must run in the NEW private-network environment " + p.network.environmentName + ", never the existing one");
  need(cfg.triggerType === "Schedule" && cfg.scheduleTriggerConfig?.cronExpression === p.worker.scheduleCron, "schedule must be " + p.worker.scheduleCron);
  need(cfg.scheduleTriggerConfig?.parallelism === 1 && cfg.replicaRetryLimit === 0, "single replica, no platform retries");
  const regs = cfg.registries ?? [];
  need(regs.length === 1 && serverOk(p, ids, regs[0].server) && lc(regs[0].identity) === lc(ids.workerIdentity) && !regs[0].passwordSecretRef, "registry pull must use the worker identity on the existing registry");
  const secrets = cfg.secrets ?? [];
  const nameOk = secrets[0]?.name === "web-risk-key" || (secrets[0]?.name === MASKED && compiledOk);
  need(secrets.length === 1 && nameOk && !("value" in secrets[0]) &&
    kvUrlOk(p, ids, secrets[0].keyVaultUrl, p.worker.webRiskSecretName) &&
    lc(secrets[0].identity) === lc(ids.workerIdentity), "exactly one Key Vault reference: the Web Risk key, via the worker identity" + (secrets[0]?.name === MASKED && !compiledOk ? MASK_NOTE : ""));
  const c = (props.template?.containers ?? [])[0] ?? {};
  need((props.template?.containers ?? []).length === 1, "exactly one container");
  need(imageOk(p, ids, c.image, "cbc-azure-worker", digest), "image must be the approved cbc-azure-worker digest");
  const env = envMap(c);
  for (const name of env.keys()) {
    need(["CBC_WORKER_DATABASE_URL", "CBC_WORKER_AZURE_CLIENT_ID", "AZURE_CLIENT_ID", "CBC_WEB_RISK_API_KEY", "CBC_WORKER_PROVIDER_DAILY_CAP", "CBC_WORKER_PROVIDER_MONTHLY_CAP", ...Object.keys(WORKER_SETTINGS_ENV)].includes(name), "unexpected environment variable " + name);
    need(!/SUPABASE|INNGEST|SERVICE_ROLE|PASSWORD/i.test(name), "legacy credential variable " + name);
  }
  need(env.get("CBC_WORKER_DATABASE_URL")?.value === `postgres://${p.database.workerRole}@${p.database.host}:5432/${p.database.name}`, "worker must connect as " + p.database.workerRole + " without a password");
  const keyRef = env.get("CBC_WEB_RISK_API_KEY")?.secretRef;
  need((keyRef === "web-risk-key" || (keyRef === MASKED && compiledOk)) && !("value" in (env.get("CBC_WEB_RISK_API_KEY") ?? {})), "the Web Risk key must be a secret reference" + (keyRef === MASKED && !compiledOk ? MASK_NOTE : ""));
  for (const [name, e] of env) if (name !== "CBC_WEB_RISK_API_KEY") need(e?.secretRef === undefined, name + " must not be secret-backed");
  need(env.get("CBC_WORKER_PROVIDER_DAILY_CAP")?.value === String(p.worker.providerDailyCap) && !env.get("CBC_WORKER_PROVIDER_DAILY_CAP")?.secretRef, "the daily provider cap must be " + p.worker.providerDailyCap);
  need(env.get("CBC_WORKER_PROVIDER_MONTHLY_CAP")?.value === String(p.worker.providerMonthlyCap) && !env.get("CBC_WORKER_PROVIDER_MONTHLY_CAP")?.secretRef, "the monthly provider cap must be " + p.worker.providerMonthlyCap);
  for (const [name, field] of Object.entries(WORKER_SETTINGS_ENV)) {
    need(env.get(name)?.value === String(p.worker[field]) && !env.get(name)?.secretRef, `${name} must be ${p.worker[field]} (worker.${field})`);
  }
  need(identityRef(env.get("CBC_WORKER_AZURE_CLIENT_ID")?.value, p.worker.workerIdentityName), "CBC_WORKER_AZURE_CLIENT_ID must be the worker identity");
  need(identityRef(env.get("AZURE_CLIENT_ID")?.value, p.web.webIdentityName), "AZURE_CLIENT_ID (identity-separation check) must be the web identity");
  return problems;
}

// ------------------------------------------------------------------------------------------- network resources
function checkNetworkResource(kind, p, ids, after) {
  const problems = [];
  const need = (cond, msg) => { if (!cond) problems.push(kind + ": " + msg); };
  const props = after?.properties ?? {};
  const n = p.network;
  if (kind === "vnet") {
    need(JSON.stringify(props.addressSpace?.addressPrefixes) === JSON.stringify([n.vnetAddressPrefix]), "address space must be exactly " + n.vnetAddressPrefix);
    const subnets = props.subnets ?? [];
    need(subnets.length === 2, "exactly two subnets");
    const apps = subnets.find((x) => x.name === "snet-cbc-aca"), pe = subnets.find((x) => x.name === "snet-cbc-pe");
    need(apps?.properties?.addressPrefix === n.appsSubnetPrefix, "Container Apps subnet must be " + n.appsSubnetPrefix);
    const del = apps?.properties?.delegations ?? [];
    need(del.length === 1 && del[0]?.properties?.serviceName === "Microsoft.App/environments", "Container Apps subnet must be delegated to Microsoft.App/environments only");
    need(pe?.properties?.addressPrefix === n.endpointSubnetPrefix && (pe?.properties?.delegations ?? []).length === 0, "endpoint subnet must be " + n.endpointSubnetPrefix + " with no delegation");
    need((props.virtualNetworkPeerings ?? []).length === 0, "no peering");
    need(props.enableDdosProtection !== true && !props.ddosProtectionPlan, "no DDoS protection plan (separate cost decision)");
    for (const sn of subnets) need(!sn?.properties?.natGateway && !sn?.properties?.routeTable, `subnet ${sn?.name} must not attach a NAT gateway or route table`);
  }
  if (kind === "dnsZone") need(lc(after?.location ?? "global") === "global", "private DNS zones are global");
  if (kind === "dnsLink") {
    need(props.registrationEnabled === false, "auto-registration must be off");
    need(lc(props.virtualNetwork?.id) === lc(ids.vnet), "must link only the new virtual network");
  }
  if (kind === "endpoint") {
    need(lc(props.subnet?.id) === lc(ids.endpointSubnet), "must sit in the endpoint subnet");
    const conns = props.privateLinkServiceConnections ?? [];
    need(conns.length === 1 && (props.manualPrivateLinkServiceConnections ?? []).length === 0, "exactly one automatic private link connection");
    need(lc(conns[0]?.properties?.privateLinkServiceId) === lc(ids.postgres), "must target the existing server " + p.existing.postgresServerName + " exactly");
    need(JSON.stringify(conns[0]?.properties?.groupIds) === '["postgresqlServer"]', "groupIds must be [postgresqlServer]");
  }
  if (kind === "endpointDns") {
    const cfgs = props.privateDnsZoneConfigs ?? [];
    need(cfgs.length === 1 && lc(cfgs[0]?.properties?.privateDnsZoneId) === lc(ids.dnsZone), "must register only in privatelink.postgres.database.azure.com");
  }
  if (kind === "environment") {
    need(lc(props.vnetConfiguration?.infrastructureSubnetId) === lc(ids.appsSubnet), "must use the delegated Container Apps subnet");
    need(props.vnetConfiguration?.internal === false, "ingress must stay external (public website)");
    const wp = props.workloadProfiles ?? [];
    need(wp.length === 1 && wp[0]?.workloadProfileType === "Consumption", "Consumption workload profile only (a Dedicated profile adds a management charge)");
    need(props.zoneRedundant !== true, "zone redundancy is a separate cost decision");
    const la = props.appLogsConfiguration?.logAnalyticsConfiguration ?? {};
    need(props.appLogsConfiguration?.destination === "log-analytics", "logs go to the existing Log Analytics workspace");
    need(!la.sharedKey || /^\[/.test(la.sharedKey) || la.sharedKey === "*******", "the workspace key must not appear in clear in the what-if");
  }
  return problems;
}

// Compiled azure-private-network.bicep: every resource conditional on deployNetwork (default false), exactly the
// six expected types, never a firewall rule / public IP / NAT / peering / gateway, endpoint on postgresqlServer.
export function checkCompiledNetwork(template) {
  const problems = [];
  const need = (cond, msg) => { if (!cond) problems.push(msg); };
  need(template?.parameters?.deployNetwork?.defaultValue === false, "deployNetwork must default to false");
  const resources = Array.isArray(template?.resources) ? template.resources : Object.values(template?.resources ?? {});
  const created = resources.filter((r) => !r?.existing);
  const types = created.map((r) => r.type).sort();
  need(JSON.stringify(types) === JSON.stringify(["Microsoft.App/managedEnvironments", "Microsoft.Network/privateDnsZones", "Microsoft.Network/privateDnsZones/virtualNetworkLinks",
    "Microsoft.Network/privateEndpoints", "Microsoft.Network/privateEndpoints/privateDnsZoneGroups", "Microsoft.Network/virtualNetworks"]), "unexpected compiled resource set: " + types.join(","));
  for (const r of created) need(r.condition === "[parameters('deployNetwork')]", `${r.type} must be conditional on deployNetwork only`);
  const text = JSON.stringify(template);
  need(!/flexibleServers\/firewallRules|publicIPAddresses|natGateways|virtualNetworkPeerings|virtualNetworkGateways|ddosProtectionPlans|bastionHosts/.test(text), "forbidden resource type referenced");
  need(!/0\.0\.0\.0/.test(text), "no 0.0.0.0 address anywhere");
  need(text.includes('"groupIds":["postgresqlServer"]'), "endpoint groupIds must be postgresqlServer");
  need(text.includes('"name":"privatelink.postgres.database.azure.com"') || text.includes("privatelink.postgres.database.azure.com"), "private DNS zone name");
  const env = created.find((r) => r.type === "Microsoft.App/managedEnvironments");
  need(JSON.stringify(env?.properties?.workloadProfiles) === '[{"name":"Consumption","workloadProfileType":"Consumption"}]', "environment must be Consumption-only");
  need(env?.properties?.vnetConfiguration?.internal === false, "environment ingress must be external");
  return problems;
}

// ------------------------------------------------------------------------------------------- compiled drift
// Run on freshly compiled ARM JSON (CI compiled-iac job): every role assignment in each template must bind exactly
// the expression principalBinding() accepts for that template's own identity.
export function checkCompiledPrincipals(template, param) {
  const problems = [];
  const resources = Array.isArray(template?.resources) ? template.resources : Object.values(template?.resources ?? {});
  const roles = resources.filter((r) => r?.type === "Microsoft.Authorization/roleAssignments");
  if (roles.length === 0) problems.push("no role assignments found in the compiled template");
  for (const r of roles) {
    if (r?.properties?.principalId !== COMPILED_PRINCIPAL(param)) problems.push(`role assignment ${r?.name ?? "?"} binds ${r?.properties?.principalId}, expected ${COMPILED_PRINCIPAL(param)}`);
    if (r?.properties?.principalType !== "ServicePrincipal") problems.push(`role assignment ${r?.name ?? "?"} principalType is not ServicePrincipal`);
  }
  return { problems, count: roles.length };
}

// Gate 020A step 5: run on the compiled web ARM JSON, by CI (--compiled-drift) and by the operator (--compiled-template).
// Proves what real what-if output masks or omits: secret names and order, the Key Vault secret parameter each one
// reads, which environment variable consumes which secret, and principalType on all four role assignments.
export function checkCompiledWebApp(template) {
  const problems = [];
  const resources = Array.isArray(template?.resources) ? template.resources : Object.values(template?.resources ?? {});
  const apps = resources.filter((r) => r?.type === "Microsoft.App/containerApps");
  if (apps.length !== 1) return [`expected exactly one Microsoft.App/containerApps resource, found ${apps.length}`];
  const props = apps[0].properties ?? {};
  const secrets = props.configuration?.secrets ?? [];
  if (secrets.length !== WEB_SECRETS.length) problems.push(`expected ${WEB_SECRETS.length} secrets, found ${secrets.length}`);
  WEB_SECRETS.forEach((w, i) => {
    const s = secrets[i] ?? {};
    if (s.name !== w.name) problems.push(`secret ${i + 1} is ${s.name}, expected ${w.name}`);
    if ("value" in s) problems.push(`secret ${w.name} has an inline value`);
    const params = [...String(s.keyVaultUrl ?? "").matchAll(/parameters\('([^']*)'\)/g)].map((m) => m[1]);
    const secretParams = params.filter((x) => x !== "keyVaultName");
    if (secretParams.length !== 1 || secretParams[0] !== w.param) problems.push(`secret ${w.name} must read only parameter ${w.param}, reads ${secretParams.join(",") || "none"}`);
    if (!String(s.keyVaultUrl ?? "").includes("secrets/")) problems.push(`secret ${w.name} is not a Key Vault secret URL`);
  });
  const containers = props.template?.containers ?? [];
  if (containers.length !== 1) problems.push(`expected one container, found ${containers.length}`);
  const env = envMap(containers[0]);
  for (const w of WEB_SECRETS) {
    const e = env.get(w.env);
    if (!e || e.secretRef !== w.name || "value" in e) problems.push(`${w.env} must come from secret ${w.name}`);
  }
  for (const [name, e] of env) if (e?.secretRef !== undefined && !WEB_SECRETS.some((w) => w.env === name)) problems.push(`unexpected secret-backed variable ${name}`);
  const pr = checkCompiledPrincipals(template, "webIdentityName");
  problems.push(...pr.problems);
  if (pr.count !== 4) problems.push(`expected 4 role assignments, found ${pr.count}`);
  return problems;
}

// Gate 020A: the worker job's compiled template proves what real what-if masks or omits: the one secret's name, the
// Key Vault parameter it reads, that only CBC_WEB_RISK_API_KEY consumes it, and principalType on both role assignments.
export function checkCompiledWorkerJob(template) {
  const problems = [];
  const resources = Array.isArray(template?.resources) ? template.resources : Object.values(template?.resources ?? {});
  const jobs = resources.filter((r) => r?.type === "Microsoft.App/jobs");
  if (jobs.length !== 1) return [`expected exactly one Microsoft.App/jobs resource, found ${jobs.length}`];
  const props = jobs[0].properties ?? {};
  const secrets = props.configuration?.secrets ?? [];
  if (secrets.length !== 1) problems.push(`expected 1 secret, found ${secrets.length}`);
  const s = secrets[0] ?? {};
  if (s.name !== "web-risk-key") problems.push(`the secret is ${s.name}, expected web-risk-key`);
  if ("value" in s) problems.push("the secret has an inline value");
  const secretParams = [...String(s.keyVaultUrl ?? "").matchAll(/parameters\('([^']*)'\)/g)].map((m) => m[1]).filter((x) => x !== "keyVaultName");
  if (secretParams.length !== 1 || secretParams[0] !== "webRiskSecretName") problems.push(`the secret must read only parameter webRiskSecretName, reads ${secretParams.join(",") || "none"}`);
  if (!String(s.keyVaultUrl ?? "").includes("secrets/")) problems.push("the secret is not a Key Vault secret URL");
  const containers = props.template?.containers ?? [];
  if (containers.length !== 1) problems.push(`expected one container, found ${containers.length}`);
  for (const [name, e] of envMap(containers[0])) {
    if (name === "CBC_WEB_RISK_API_KEY") { if (e?.secretRef !== "web-risk-key" || "value" in e) problems.push("CBC_WEB_RISK_API_KEY must come from secret web-risk-key"); }
    else if (e?.secretRef !== undefined) problems.push(`unexpected secret-backed variable ${name}`);
  }
  if (!envMap(containers[0]).has("CBC_WEB_RISK_API_KEY")) problems.push("CBC_WEB_RISK_API_KEY is missing");
  const pr = checkCompiledPrincipals(template, "workerIdentityName");
  problems.push(...pr.problems);
  if (pr.count !== 2) problems.push(`expected 2 role assignments, found ${pr.count}`);
  return problems;
}

// ------------------------------------------------------------------------------------------- CLI
if (isMain(import.meta.url)) {
  const arg = (n) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : undefined; };
  if (process.argv.includes("--compiled-drift")) {
    const web = checkCompiledPrincipals(JSON.parse(readFileSync(arg("web"), "utf8")), "webIdentityName");
    const worker = checkCompiledPrincipals(JSON.parse(readFileSync(arg("worker"), "utf8")), "workerIdentityName");
    const network = arg("network") ? checkCompiledNetwork(JSON.parse(readFileSync(arg("network"), "utf8"))) : ["--network <compiled azure-private-network.json> is required"];
    const webApp = checkCompiledWebApp(JSON.parse(readFileSync(arg("web"), "utf8")));
    const workerJob = checkCompiledWorkerJob(JSON.parse(readFileSync(arg("worker"), "utf8")));
    const problems = [...web.problems, ...webApp.map((x) => "web app: " + x), ...worker.problems, ...workerJob.map((x) => "worker job: " + x), ...network.map((x) => "network: " + x)];
    for (const x of problems) console.error("DRIFT: " + x);
    if (problems.length || web.count !== 4 || worker.count !== 2) { console.error(`expected 4 web and 2 worker role assignments, found ${web.count} and ${worker.count}`); process.exit(1); }
    console.log(`compiled templates match the what-if guard: ${web.count} web and ${worker.count} worker role assignments bound; web and worker secrets and their variables as expected; private network default-off, 6 resources, no firewall rule`);
    process.exit(0);
  }
  const profilePath = arg("profile"), whatifPath = arg("whatif"), component = arg("component"), enabledRaw = arg("enabled");
  if (!profilePath || !whatifPath || !component || !["true", "false"].includes(enabledRaw ?? "")) {
    console.error("usage: check-cleanstart-whatif.mjs --profile <p.json> --component web|web-cutover|web-rollback|worker|worker-image-update|worker-settings-update|worker-identity|network --enabled true|false --whatif <w.json> [--image-digest <hex>] [--principal-id <guid>] [--schema-evidence <file>] [--live-target-evidence <file>] [--compiled-template <component .arm.json>]");
    process.exit(2);
  }
  const { problems, summary } = checkWhatIf(JSON.parse(readFileSync(profilePath, "utf8")), JSON.parse(readFileSync(whatifPath, "utf8")),
    { component, enabled: enabledRaw === "true", imageDigest: arg("image-digest"), principalId: arg("principal-id"),
      schemaEvidence: arg("schema-evidence") ? readFileSync(arg("schema-evidence")) : undefined,
      liveTarget: arg("live-target-evidence") ? readFileSync(arg("live-target-evidence")) : undefined,
      compiledTemplate: arg("compiled-template") ? JSON.parse(readFileSync(arg("compiled-template"), "utf8").replace(/^\uFEFF/, "")) : undefined, schemaMaxAgeHours: Number(arg("schema-max-age-hours") ?? 24) });
  for (const s of summary) console.log("  " + s);
  if (problems.length) {
    for (const x of problems) console.error("REFUSE: " + x);
    process.exit(1);
  }
  console.log(`clean-start what-if accepted for ${component} (enabled=${enabledRaw}). A human review is still required before any approved apply.`);
}
