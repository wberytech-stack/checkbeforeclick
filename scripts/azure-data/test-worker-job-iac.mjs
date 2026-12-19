// Offline, zero-cloud checks for the opt-in Container Apps scheduled worker.
// These guard invariants, not Bicep compilation or actual Azure permissions.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../../infra/azure/hosting/azure-url-worker-job.bicep', import.meta.url), 'utf8');

const checks = [
  ['resource-group only', /targetScope\s*=\s*'resourceGroup'/],
  ['worker opt-in defaults off', /param deployWorker bool = false/],
  ['daily budget param bounded to the reviewed ceiling', /@minValue\(0\)\s+@maxValue\(300\)\s+param providerDailyCap int = 96/],
  ['monthly budget param bounded to the reviewed ceiling', /@minValue\(0\)\s+@maxValue\(5000\)\s+param providerMonthlyCap int = 2000/],
  ['daily cap reaches the worker', /name: 'CBC_WORKER_PROVIDER_DAILY_CAP'\s+value: string\(providerDailyCap\)/],
  ['monthly cap reaches the worker', /name: 'CBC_WORKER_PROVIDER_MONTHLY_CAP'\s+value: string\(providerMonthlyCap\)/],
  ['five-minute schedule is the default', /param scheduleCron string = '\*\/5 \* \* \* \*'/],
  // Gate 021C: every minute is an allowed choice; batch settings are bounded and default to one scan per run.
  ['every-minute schedule is an allowed choice', /'\*\/1 \* \* \* \*'/],
  ['batch size bounded 1..3, default 1', /@minValue\(1\)\s+@maxValue\(3\)\s+param workerBatchSize int = 1\n/],
  ['concurrency bounded 1..3, default 1', /@minValue\(1\)\s+@maxValue\(3\)\s+param workerConcurrency int = 1\n/],
  ['per-scan work limit bounded 1..60 s, default 60 s', /@minValue\(1000\)\s+@maxValue\(60000\)\s+param workerMaxWorkMs int = 60000\n/],
  ['batch size reaches the worker', /name: 'CBC_WORKER_BATCH_SIZE'\s+value: string\(workerBatchSize\)/],
  ['concurrency reaches the worker', /name: 'CBC_WORKER_CONCURRENCY'\s+value: string\(workerConcurrency\)/],
  ['per-scan work limit reaches the worker', /name: 'CBC_WORKER_MAX_WORK_MS'\s+value: string\(workerMaxWorkMs\)/],
  ['paid-provider opt-in defaults off', /param allowPaidProvider bool = false/],
  ['all three opt-ins required for the job', /var enableJob = deployWorker && allowPaidProvider && schemaPrerequisitesVerified && length\(schemaEvidenceSha256\) == 64\n/],
  ['evidence hash defaults empty (identity-only stage supplies none)', /param schemaEvidenceSha256 string = ''/],
  ['job tagged with the evidence hash', /component: 'url-worker'\s+schemaEvidenceSha256: schemaEvidenceSha256/],
  ['schema attestation defaults off', /param schemaPrerequisitesVerified bool = false/],
  ['identity-only stage defaults off', /param provisionWorkerIdentity bool = false/],
  ['identity gate is exactly identity-only OR full job', /var enableIdentity = provisionWorkerIdentity \|\| enableJob\n/],
  ['job conditionally provisioned', /resource job 'Microsoft\.App\/jobs@[^']+' = if \(enableJob\)/],
  ['identity conditionally provisioned', /resource workerIdentity 'Microsoft\.ManagedIdentity\/userAssignedIdentities@[^']+' = if \(enableIdentity\)/],
  ['identity-only stage creates no grant or job', /^(?![\s\S]*(?:workerAcrPull|workerVaultRead|resource job)[^\n]*= if \([^)]*(?:enableIdentity|provisionWorkerIdentity))[\s\S]*$/],
  ['provisionWorkerIdentity appears only in its param and enableIdentity', /^(?:(?!provisionWorkerIdentity)[\s\S])*param provisionWorkerIdentity[^\n]*\n(?:(?!provisionWorkerIdentity)[\s\S])*var enableIdentity = provisionWorkerIdentity[^\n]*\n(?:(?!provisionWorkerIdentity)[\s\S])*$/],
  ['registry grant conditionally provisioned', /resource workerAcrPull 'Microsoft\.Authorization\/roleAssignments@[^']+' = if \(enableJob\)/],
  ['vault grant conditionally provisioned', /resource workerVaultRead 'Microsoft\.Authorization\/roleAssignments@[^']+' = if \(enableJob\)/],
  ['registry scope limited', /scope: registry/],
  ['single-secret RBAC scope', /resource providerSecret 'Microsoft\.KeyVault\/vaults\/secrets@[^']+' existing = \{[\s\S]*?parent: vault[\s\S]*?name: webRiskSecretName[\s\S]*?\}/],
  ['vault grant uses only provider secret', /name: guid\(providerSecret\.id, workerIdentity!\.id, roleKeyVaultSecretsUser\)\s+scope: providerSecret/],
  ['web identity only referenced', /resource webIdentity 'Microsoft\.ManagedIdentity\/userAssignedIdentities@[^']+' existing =/],
  ['separate worker identity assigned', /userAssignedIdentities:\s*\{\s*'\$\{workerIdentity!\.id\}': \{\}/],
  ['worker identity used for registry', /server: registry\.properties\.loginServer\s+identity: workerIdentity!\.id/],
  ['worker identity used for Key Vault', /keyVaultUrl: '\$\{vault\.properties\.vaultUri\}secrets\/\$\{webRiskSecretName\}'\s+identity: workerIdentity!\.id/],
  ['image digest length constrained', /@minLength\(64\)\s+@maxLength\(64\)\s+param workerImageSha256 string/],
  ['immutable image digest', /image: '\$\{registry\.properties\.loginServer\}\/cbc-azure-worker@sha256:\$\{workerImageSha256\}'/],
  ['scheduled not event or manual', /triggerType: 'Schedule'/],
  ['bounded cron choices', /'\*\/5 \* \* \* \*'[\s\S]*'\*\/15 \* \* \* \*'[\s\S]*'0 \* \* \* \*'/],
  ['single parallel replica', /parallelism: 1/],
  ['single successful completion', /replicaCompletionCount: 1/],
  ['bounded platform timeout', /replicaTimeout: 180/],
  ['no automatic platform retries', /replicaRetryLimit: 0/],
  ['worker-only database role', /value: 'postgres:\/\/cbc_worker@\$\{databaseHost\}:5432\/\$\{databaseName\}'/],
  ['worker client ID passed', /name: 'CBC_WORKER_AZURE_CLIENT_ID'\s+value: workerIdentity!\.properties\.clientId/],
  ['web client ID passed for separation check', /name: 'AZURE_CLIENT_ID'\s+value: webIdentity\.properties\.clientId/],
  ['provider key injected only as secret reference', /name: 'CBC_WEB_RISK_API_KEY'\s+secretRef: 'web-risk-key'/],
  ['no HTTP ingress', /resource job[\s\S]*template:\s*\{\s*containers:/],
  ['no web or legacy provider environment credentials', /name: 'CBC_WORKER_DATABASE_URL'/],
];

function failedChecks(s) {
  return checks.filter(([, pattern]) => !pattern.test(s)).map(([name]) => name);
}
assert.deepEqual(failedChecks(source), [], 'Worker IaC contract must pass every guard');
assert.doesNotMatch(source, /\bingress\s*:/, 'Worker must have no ingress');
assert.doesNotMatch(source, /\b(password|adminUserEnabled|SUPABASE_SERVICE_ROLE_KEY|INNGEST_SIGNING_KEY)\s*:/, 'No legacy or password secrets');
assert.doesNotMatch(source, /name: 'CBC_WEB_RISK_API_KEY'\s+value:/, 'Provider key must not be plain text');

const mutations = [
  ['job without evidence hash', s => s.replace(' && length(schemaEvidenceSha256) == 64', '')],
  ['evidence length check weakened', s => s.replace('length(schemaEvidenceSha256) == 64', 'length(schemaEvidenceSha256) >= 0')],
  ['evidence tag dropped', s => s.replace('    schemaEvidenceSha256: schemaEvidenceSha256\n','')],
  ['evidence param defaulted to a value', s => s.replace("param schemaEvidenceSha256 string = ''", "param schemaEvidenceSha256 string = '"+'0'.repeat(64)+"'")],
  ['job without schema attestation', s => s.replace('deployWorker && allowPaidProvider && schemaPrerequisitesVerified', 'deployWorker && allowPaidProvider')],
  ['schema attestation defaults on', s => s.replace('param schemaPrerequisitesVerified bool = false', 'param schemaPrerequisitesVerified bool = true')],
  ['identity stage defaults on', s => s.replace('param provisionWorkerIdentity bool = false', 'param provisionWorkerIdentity bool = true')],
  ['identity stage also enables job', s => s.replace('var enableJob = deployWorker && allowPaidProvider && schemaPrerequisitesVerified', 'var enableJob = (deployWorker && allowPaidProvider && schemaPrerequisitesVerified) || provisionWorkerIdentity')],
  ['identity stage also grants registry access', s => s.replace('workerAcrPull \'Microsoft.Authorization/roleAssignments@2022-04-01\' = if (enableJob)', 'workerAcrPull \'Microsoft.Authorization/roleAssignments@2022-04-01\' = if (enableIdentity)')],
  ['identity unconditional', s => s.replace("= if (enableIdentity) {\n  name: workerIdentityName", "= {\n  name: workerIdentityName")],
  ['identity only on identity stage (full job would lack it)', s => s.replace('var enableIdentity = provisionWorkerIdentity || enableJob', 'var enableIdentity = provisionWorkerIdentity')],

  ['raised daily ceiling', s => s.replace('@maxValue(300)', '@maxValue(30000)')],
  ['raised monthly ceiling', s => s.replace('@maxValue(5000)', '@maxValue(500000)')],
  ['daily cap not delivered', s => s.replace('value: string(providerDailyCap)', "value: '300'")],
  ['monthly cap not delivered', s => s.replace('value: string(providerMonthlyCap)', "value: '5000'")],
  ['raised batch ceiling', s => s.replace('@maxValue(3)\nparam workerBatchSize', '@maxValue(10)\nparam workerBatchSize')],
  ['raised concurrency ceiling', s => s.replace('@maxValue(3)\nparam workerConcurrency', '@maxValue(4)\nparam workerConcurrency')],
  ['raised work-limit ceiling', s => s.replace('@maxValue(60000)', '@maxValue(600000)')],
  ['batch size defaults above one', s => s.replace('param workerBatchSize int = 1', 'param workerBatchSize int = 3')],
  ['batch size not delivered', s => s.replace('value: string(workerBatchSize)', "value: '10'")],
  ['concurrency not delivered', s => s.replace('value: string(workerConcurrency)', "value: '4'")],
  ['work limit not delivered', s => s.replace('value: string(workerMaxWorkMs)', "value: '600000'")],
  ['accidental worker provisioning', s => s.replace('param deployWorker bool = false', 'param deployWorker bool = true')],
  ['accidental paid calls', s => s.replace('param allowPaidProvider bool = false', 'param allowPaidProvider bool = true')],
  ['weakened double opt-in', s => s.replace('deployWorker && allowPaidProvider', 'deployWorker || allowPaidProvider')],
  ['unconditional job', s => s.replace("resource job 'Microsoft.App/jobs@2024-03-01' = if (enableJob)", "resource job 'Microsoft.App/jobs@2024-03-01' =")],
  ['vault-wide secret access', s => s.replace('scope: providerSecret', 'scope: vault')],
  ['wrong registry identity', s => s.replace('identity: workerIdentity!.id', 'identity: webIdentity.id')],
  ['mutable image', s => s.replace('cbc-azure-worker@sha256:', 'cbc-azure-worker:latest')],
  ['parallel provider requests', s => s.replace('parallelism: 1', 'parallelism: 5')],
  ['unbounded retry charges', s => s.replace('replicaRetryLimit: 0', 'replicaRetryLimit: 10')],
  ['provider key plain text', s => s.replace("secretRef: 'web-risk-key'", "value: 'hardcoded'")],
];
for (const [name, mutate] of mutations) {
  const altered = mutate(source);
  assert.notEqual(altered, source, 'Mutation must modify source: ' + name);
  const detected = failedChecks(altered).length > 0 ||
    /name: 'CBC_WEB_RISK_API_KEY'\s+value:/.test(altered);
  assert.ok(detected, 'Safety regression escaped guards: ' + name);
}
console.log('Azure worker IaC: ' + (checks.length + 3) + ' checks passed; ' + mutations.length + ' safety mutations detected; 0 Azure calls');
