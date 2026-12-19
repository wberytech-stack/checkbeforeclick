/**
 * Static safety tests for the Azure hosting artifacts (Gate 006B; reduced to the Azure-only
 * stack in Gate 020R, which removed the legacy Supabase/Inngest/Vercel app and its hosting).
 *
 *   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/azure-hosting/test-hosting-safety.ts
 *
 * Reads files only. No network, no Docker, no Azure. Asserts that the images are non-root,
 * pinned and secret-free by construction, that no workflow can reach Azure, that the
 * Bicep references Key Vault secrets by name only, and that no legacy stack comes back.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
// Line endings are normalized so the checks give the same result on an LF checkout
// (CI) and a CRLF checkout (Windows with core.autocrlf=true).
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8").replace(/\r\n?/g, "\n");

let failures = 0;
let passes = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) {
    passes++;
    console.log(`ok   ${name}`);
  } else {
    failures++;
    console.log(`FAIL ${name}${detail ? ` - ${detail}` : ""}`);
  }
}

// Patterns that must never appear in committed hosting artifacts.
const SECRET_PATTERNS: Array<[string, RegExp]> = [
  ["JWT", /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./],
  ["Stripe key", /\b(sk|rk)_(live|test)_[A-Za-z0-9]{8,}/],
  ["Anthropic key", /sk-ant-[A-Za-z0-9_-]{8,}/],
  ["Google API key", /AIza[0-9A-Za-z_-]{30,}/],
  ["Resend key", /\bre_[A-Za-z0-9]{20,}/],
  ["private key block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["connection string password", /postgres(ql)?:\/\/[^:\s/]+:[^@\s]+@/],
  ["ACR admin password", /adminUserEnabled:\s*true/],
];
function noSecrets(label: string, text: string) {
  const hits = SECRET_PATTERNS.filter(([, re]) => re.test(text)).map(([n]) => n);
  check(`${label}: no secret patterns`, hits.length === 0, hits.join(", "));
}

// ---------------------------------------------------------------- images
for (const f of ["Dockerfile.azure-web", "Dockerfile.azure-worker"]) {
  const df = read(f);
  noSecrets(f, df);
  check(`${f}: Node image pinned to an exact version`, /^ARG NODE_IMAGE=node:\d+\.\d+\.\d+-/m.test(df));
  check(`${f}: runs as the non-root node user`, /^USER node$/m.test(df));
  check(`${f}: no build arguments carry credentials`, !/^ARG (?!NODE_IMAGE)/m.test(df));
  check(`${f}: no legacy stack`, !/SUPABASE|INNGEST|VERCEL/i.test(df.replace(/^#.*$/gm, "")));
}
check("legacy Dockerfile is gone", !exists("Dockerfile"));

// ---------------------------------------------------------------- .dockerignore
const di = read(".dockerignore").split(/\r?\n/).map((l) => l.trim());
for (const p of [".env", ".env.*", "**/.env", "**/.env.*", ".git", "node_modules", ".next", "*.pem", "*.key", ".npmrc"]) {
  check(`.dockerignore: excludes ${p}`, di.includes(p));
}
check(".dockerignore: never re-includes .env", !di.some((l) => l.startsWith("!") && l.includes(".env")));
check(".dockerignore: the only re-include is the worker entrypoint",
  JSON.stringify(di.filter((l) => l.startsWith("!") && l !== "!README.md")) === JSON.stringify(["!scripts/azure-data/azure-url-worker-main.ts"]));

// ---------------------------------------------------------------- app wiring
check("next.config: output standalone", /output:\s*"standalone"/.test(read("next.config.ts")));
const health = read("app/api/healthz/route.ts");
check("healthz: no database or env access", !/supabase|from "pg"|process\.env/.test(health));
// Anchored exclusion of exactly api/healthz (it may be the last alternative of the lookahead).
check("proxy: matcher excludes exactly api/healthz", /\(\?!(?:[^)]*\|)?api\/healthz\$(?:\||\))/.test(read("proxy.ts")) &&
  !/\(\?![^)]*\bapi\/(?:\||\)|\.\*)/.test(read("proxy.ts")));
check("proxy: applies the Azure allowlist unconditionally",
  /classifyAzureWebPath\(request\.nextUrl\.pathname\)/.test(read("proxy.ts")) && !/CBC_AZURE_ONLY_MODE/.test(read("proxy.ts")));
// Gate 008B: the callback delegates to the Azure handler, whose Location comes only from the
// server-configured public origin (never request.url, Host or query).
{
  const cb = read("app/auth/callback/route.ts");
  const http = read("src/security/azureCallbackHttp.ts");
  check("app/auth/callback/route.ts: Azure callback redirects only to the configured public origin",
    /runAzureCallbackRoute\(/.test(cb) && !/new URL\(/.test(cb) && /const origin = trustedOrigin\(config\.publicOrigin\);/.test(http) &&
    (http.match(/headers\.set\("Location"/g) ?? []).length === 1 && /headers\.set\("Location", `\$\{origin\}/.test(http));
}

// ---------------------------------------------------------------- Bicep
for (const f of ["infra/azure/hosting/azure-only-web.bicep", "infra/azure/hosting/azure-url-worker-job.bicep"]) {
  const b = read(f);
  noSecrets(f, b);
  check(`${f}: secrets come from Key Vault references`, /keyVaultUrl:/.test(b) && !/\bvalue:\s*'[A-Za-z0-9+/=_-]{40,}'/.test(b));
  check(`${f}: no legacy settings`, !/name: '(?:[A-Z_]*SUPABASE[A-Z_]*|INNGEST_[A-Z_]+|VERCEL[A-Z_]*)'/.test(b));
}
for (const gone of ["infra/azure/hosting/main.bicep", "infra/azure/hosting/main.parameters.json", "infra/azure/hosting/staging-app.bicep", "infra/azure/hosting/modules"]) {
  check(`legacy hosting removed: ${gone}`, !exists(gone));
}

// ---------------------------------------------------------------- workflows
for (const f of readdirSync(path.join(ROOT, ".github", "workflows"))) {
  const t = read(path.join(".github", "workflows", f));
  check(`${f}: does not call Azure`, !/azure\/login|az containerapp|az acr|az deployment/.test(t));
  check(`${f}: no legacy stack settings`, !/SUPABASE|INNGEST|VERCEL_/.test(t));
}

// ---------------------------------------------------------------- no legacy dependencies or imports
{
  const pkg = JSON.parse(read("package.json"));
  const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  check("package.json: no Supabase, Inngest or Vercel packages", !deps.some((d) => /^@supabase\/|^inngest$|^@vercel\/|^vercel$/.test(d)), deps.join(", "));
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(path.join(ROOT, dir))) {
      const p = path.join(dir, e);
      if (statSync(path.join(ROOT, p)).isDirectory()) walk(p);
      else if (/\.(ts|tsx|mjs|js)$/.test(e) && /from ["'](?:@supabase\/|inngest)/.test(read(p))) offenders.push(p);
    }
  };
  for (const d of ["app", "src"]) walk(d);
  for (const f of ["proxy.ts", "next.config.ts"]) if (/from ["'](?:@supabase\/|inngest)/.test(read(f))) offenders.push(f);
  check("app, src and root: no Supabase or Inngest imports", offenders.length === 0, offenders.join(", "));
}

function exists(p: string): boolean {
  try { statSync(path.join(ROOT, p)); return true; } catch { return false; }
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
