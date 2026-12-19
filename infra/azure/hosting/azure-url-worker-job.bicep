// Draft only: dedicated scheduled Azure Container Apps URL worker.
// NO resource is created unless both deployWorker and allowPaidProvider are true.
// Founder must approve an Azure what-if, resource creation, provider billing,
// managed-identity PostgreSQL grants, secrets and deployment separately.
// This is deliberately independent of the legacy Supabase/Inngest hosting IaC.
targetScope = 'resourceGroup'

param location string = resourceGroup().location
param environmentName string
param registryName string
param keyVaultName string
param webIdentityName string
param workerIdentityName string
param workerJobName string
param databaseHost string
param databaseName string
param webRiskSecretName string

// Supply an immutable SHA-256 manifest digest, never a mutable tag.
@minLength(64)
@maxLength(64)
param workerImageSha256 string

// Explicit double opt-in: scheduled executions and Web Risk requests may cost money.
param deployWorker bool = false
param allowPaidProvider bool = false

// Third and fourth opt-ins for the SCHEDULED job. Bicep cannot query the database, so the binding is evidence-based:
// schemaEvidenceSha256 is the SHA-256 of the recorded output of scripts/azure-data/verify-schema-011.sql, which
// check-schema-evidence.mjs validated (database, recency, exact migration-011 function bodies, role flags). The what-if guard
// requires that file and requires the job's schemaEvidenceSha256 tag to equal its hash. The worker also refuses to claim without 011.
param schemaPrerequisitesVerified bool = false
param schemaEvidenceSha256 string = ''

// Stage 1 (identity only, no job, no schedule, no grants): creates the worker identity so that cbc_worker can be mapped
// and migration 008 applied BEFORE any scheduled execution. Re-running it, or the full deployment, is idempotent.
param provisionWorkerIdentity bool = false

// Gate 021C: every minute is allowed. Overlapping runs are safe: claims use FOR UPDATE SKIP LOCKED with a lease
// (migration 011), and paid calls stay bounded by the provider caps below, not by the schedule.
@allowed([
  '*/1 * * * *'
  '*/5 * * * *'
  '*/15 * * * *'
  '0 * * * *'
])
param scheduleCron string = '*/5 * * * *'

// Gate 021C: scans claimed per run and processed in parallel, and the per-scan work limit. The defaults reproduce the
// previous behaviour (one scan per run). The worker refuses a combination that cannot finish inside its 120 s lease
// (src/server/workers/azureWorkerConfig.ts); the what-if guard checks the same rule against the profile.
@minValue(1)
@maxValue(3)
param workerBatchSize int = 1
@minValue(1)
@maxValue(3)
param workerConcurrency int = 1
@minValue(1000)
@maxValue(60000)
param workerMaxWorkMs int = 60000

// Platform-wide Web Risk budget enforced by the worker against migration 011 (one unit per scan, UTC day/month).
// The ceilings below equal the reviewed code ceilings; a value outside them cannot be deployed. The worker also
// aborts every run (no provider call) if the daily cap exceeds the monthly cap or any value is malformed.
// 96/day is the drain ceiling of the previously proposed 15-minute cadence, so the five-minute schedule is faster
// without raising the paid-call ceiling.
@minValue(0)
@maxValue(300)
param providerDailyCap int = 96
@minValue(0)
@maxValue(5000)
param providerMonthlyCap int = 2000

var enableJob = deployWorker && allowPaidProvider && schemaPrerequisitesVerified && length(schemaEvidenceSha256) == 64
var enableIdentity = provisionWorkerIdentity || enableJob
var roleAcrPull = '7f951dda-4ed3-4680-a7ca-43fe172d538d'
var roleKeyVaultSecretsUser = '4633458b-17de-408a-b874-0445c86b69e6'

resource environment 'Microsoft.App/managedEnvironments@2024-03-01' existing = {
  name: environmentName
}

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = {
  name: registryName
}

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: keyVaultName
}

resource webIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' existing = {
  name: webIdentityName
}

// Grant access to this secret only, not every secret in the vault.
resource providerSecret 'Microsoft.KeyVault/vaults/secrets@2023-07-01' existing = {
  parent: vault
  name: webRiskSecretName
}

// Worker identity must be distinct from the web identity. The runtime also
// compares both client IDs and refuses to run if they match.
resource workerIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = if (enableIdentity) {
  name: workerIdentityName
  location: location
  tags: {
    project: 'checkbeforeclick'
    component: 'url-worker'
  }
}

resource workerAcrPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (enableJob) {
  name: guid(registry.id, workerIdentity!.id, roleAcrPull)
  scope: registry
  properties: {
    principalId: workerIdentity!.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleAcrPull)
  }
}

resource workerVaultRead 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (enableJob) {
  name: guid(providerSecret.id, workerIdentity!.id, roleKeyVaultSecretsUser)
  scope: providerSecret
  properties: {
    principalId: workerIdentity!.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleKeyVaultSecretsUser)
  }
}

// No ingress, no web credentials, no admin database password. The worker
// obtains its own short-lived Entra PostgreSQL token at runtime.
resource job 'Microsoft.App/jobs@2024-03-01' = if (enableJob) {
  name: workerJobName
  location: location
  tags: {
    project: 'checkbeforeclick'
    component: 'url-worker'
    schemaEvidenceSha256: schemaEvidenceSha256
  }
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${workerIdentity!.id}': {}
    }
  }
  properties: {
    environmentId: environment.id
    configuration: {
      triggerType: 'Schedule'
      scheduleTriggerConfig: {
        cronExpression: scheduleCron
        parallelism: 1
        replicaCompletionCount: 1
      }
      replicaTimeout: 180
      replicaRetryLimit: 0
      registries: [
        {
          server: registry.properties.loginServer
          identity: workerIdentity!.id
        }
      ]
      secrets: [
        {
          name: 'web-risk-key'
          keyVaultUrl: '${vault.properties.vaultUri}secrets/${webRiskSecretName}'
          identity: workerIdentity!.id
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'url-worker'
          image: '${registry.properties.loginServer}/cbc-azure-worker@sha256:${workerImageSha256}'
          resources: {
            cpu: json('0.25')
            memory: '0.5Gi'
          }
          env: [
            {
              name: 'CBC_WORKER_DATABASE_URL'
              value: 'postgres://cbc_worker@${databaseHost}:5432/${databaseName}'
            }
            {
              name: 'CBC_WORKER_AZURE_CLIENT_ID'
              value: workerIdentity!.properties.clientId
            }
            {
              name: 'AZURE_CLIENT_ID'
              value: webIdentity.properties.clientId
            }
            {
              name: 'CBC_WEB_RISK_API_KEY'
              secretRef: 'web-risk-key'
            }
            {
              name: 'CBC_WORKER_PROVIDER_DAILY_CAP'
              value: string(providerDailyCap)
            }
            {
              name: 'CBC_WORKER_PROVIDER_MONTHLY_CAP'
              value: string(providerMonthlyCap)
            }
            {
              name: 'CBC_WORKER_BATCH_SIZE'
              value: string(workerBatchSize)
            }
            {
              name: 'CBC_WORKER_CONCURRENCY'
              value: string(workerConcurrency)
            }
            {
              name: 'CBC_WORKER_MAX_WORK_MS'
              value: string(workerMaxWorkMs)
            }
          ]
        }
      ]
    }
  }
  dependsOn: [
    workerAcrPull
    workerVaultRead
  ]
}

output workerJobEnabled bool = enableJob
output workerJobName string = enableJob ? job!.name : ''
