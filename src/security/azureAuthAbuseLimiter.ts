/**
 * Tier 0 authentication abuse protection (in-process, per replica).
 *
 * Protects /auth/azure/start (writes a one-time login-state row) and /auth/callback (token exchange,
 * database sign-in) from unauthenticated floods. Two independent buckets per route:
 *   - a per-client bucket, used ONLY when the deployment has declared a trusted ingress header
 *     (CBC_AZURE_TRUSTED_CLIENT_IP_HEADER) - client addresses are never taken from request headers otherwise;
 *   - a per-route aggregate bucket, always on. It bounds database/Entra load even if no client address is trusted.
 * State is bounded (maxClients). When the client table is full, unknown clients fall back to the aggregate
 * bucket only: the limiter fails toward LESS precision, never toward unbounded memory or open admission.
 * No IPs, cookies or tokens are logged or returned. This is NOT a distributed limiter: the real platform
 * limit is replicas x per-replica limits, and a WAF/Front Door control (docs/azure/edge-abuse-protection-proposal.md)
 * remains the proportionate Tier 1 follow-up.
 */
import { isIP } from "node:net";

export type AuthRoute = "start" | "callback";
export type Policy = { windowSeconds: number; perClient: number; aggregate: number };
export const AUTH_POLICIES: Record<AuthRoute, Policy> = {
  start: { windowSeconds: 60, perClient: 10, aggregate: 120 },
  callback: { windowSeconds: 60, perClient: 20, aggregate: 240 },
};
export const ALLOWED_CLIENT_IP_HEADERS = ["x-forwarded-for", "x-azure-clientip"] as const;

export type IngressHeader = (typeof ALLOWED_CLIENT_IP_HEADERS)[number];
export type TrustedIngress = { header: IngressHeader; hops: number } | null;

/** Strict parse. Anything unrecognised disables per-client keying (aggregate bucket only). */
export function parseTrustedIngress(env: Record<string, string | undefined>): TrustedIngress {
  const header = env.CBC_AZURE_TRUSTED_CLIENT_IP_HEADER?.trim().toLowerCase();
  if (!header) return null;
  if (!(ALLOWED_CLIENT_IP_HEADERS as readonly string[]).includes(header)) return null;
  const rawHops = env.CBC_AZURE_TRUSTED_PROXY_HOPS ?? "1";
  if (!/^[1-3]$/.test(rawHops)) return null;
  return { header: header as IngressHeader, hops: Number(rawHops) };
}

function normalizeAddress(raw: string): string | null {
  let value = raw.trim();
  if (!value || value.length > 64) return null;
  const bracketed = /^\[([0-9a-fA-F:.]+)\](?::\d{1,5})?$/.exec(value);
  if (bracketed) value = bracketed[1];
  else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/.test(value)) value = value.slice(0, value.lastIndexOf(":"));
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(value);
  if (mapped) value = mapped[1]; // IPv4-mapped IPv6 is the same client as the plain IPv4 address
  const family = isIP(value);
  if (family === 4) return value;
  if (family === 6) {
    // Group a customer's /64 together: a single host can rotate within its prefix for free.
    const groups = expandV6(value);
    return groups ? groups.slice(0, 4).join(":") + "::/64" : null;
  }
  return null;
}
function expandV6(value: string): string[] | null {
  const [head, tail = ""] = value.toLowerCase().split("::");
  if (value.includes(".")) return null; // IPv4-mapped forms: treat as untrusted/unknown
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const missing = value.includes("::") ? 8 - h.length - t.length : 0;
  if (missing < 0 || (!value.includes("::") && h.length !== 8)) return null;
  return [...h, ...Array(missing).fill("0"), ...t].map(g => g.padStart(4, "0"));
}

/**
 * Client key from the declared ingress header. For X-Forwarded-For the LEFTMOST values are attacker-supplied;
 * the platform proxy appends the address it observed, so the trusted entry is counted from the RIGHT by the
 * configured number of trusted proxy hops. Returns null (aggregate bucket only) on any doubt.
 */
export function clientKey(request: Request, ingress: TrustedIngress): string | null {
  if (!ingress) return null;
  const all = request.headers.get(ingress.header);
  if (!all || all.length > 512) return null;
  if (ingress.header === "x-azure-clientip") return normalizeAddress(all);
  const parts = all.split(",");
  if (parts.length > 20 || parts.length < ingress.hops) return null;
  return normalizeAddress(parts[parts.length - ingress.hops]);
}

type Bucket = { start: number; count: number };
export type Decision = { allow: true } | { allow: false; retryAfterSeconds: number };

export class AuthAbuseLimiter {
  private clients = new Map<string, Bucket>();
  private aggregate = new Map<AuthRoute, Bucket>();
  private now: () => number;
  private maxClients: number;
  constructor(now: () => number = () => performance.now(), maxClients = 5000) { this.now = now; this.maxClients = maxClients; }

  private hit(map: Map<string, Bucket> | Map<AuthRoute, Bucket>, key: string, limit: number, windowMs: number): Decision {
    const m = map as Map<string, Bucket>;
    const t = this.now();
    let b = m.get(key);
    if (!b || t - b.start >= windowMs || t < b.start) { b = { start: t, count: 0 }; m.set(key, b); }
    if (b.count >= limit) return { allow: false, retryAfterSeconds: Math.max(1, Math.ceil((b.start + windowMs - t) / 1000)) };
    b.count++;
    return { allow: true };
  }
  private lastSweep = Number.NEGATIVE_INFINITY;
  private sweep(windowMs: number): void {
    const t = this.now();
    if (t >= this.lastSweep && t - this.lastSweep < windowMs / 4) return; // at most a few sweeps per window
    this.lastSweep = t;
    for (const [k, b] of this.clients) if (t - b.start >= windowMs || t < b.start) this.clients.delete(k);
  }
  check(route: AuthRoute, client: string | null): Decision {
    const p = AUTH_POLICIES[route], windowMs = p.windowSeconds * 1000;
    if (client !== null) {
      const key = route + "|" + client;
      if (!this.clients.has(key) && this.clients.size >= this.maxClients) this.sweep(windowMs);
      if (this.clients.has(key) || this.clients.size < this.maxClients) {
        const d = this.hit(this.clients, key, p.perClient, windowMs);
        if (!d.allow) return d; // do not spend aggregate budget on an already-throttled client
      } // table full of live keys: precision is lost, the aggregate bucket below still applies
    }
    return this.hit(this.aggregate, route, p.aggregate, windowMs);
  }
  get size(): number { return this.clients.size; }
}

const SINGLETON = Symbol.for("cbc.azureAuthAbuseLimiter");
export function sharedLimiter(): AuthAbuseLimiter {
  const g = globalThis as unknown as Record<symbol, AuthAbuseLimiter | undefined>;
  return (g[SINGLETON] ??= new AuthAbuseLimiter());
}

let warned = false;
/** One operational line per process (no addresses): without a verified ingress header, one host can exhaust the aggregate bucket. */
function warnAggregateOnly(): void {
  if (warned) return;
  warned = true;
  try { console.warn("auth abuse limiter: no trusted client address configured; aggregate limits only"); } catch { /* ignore */ }
}

/** Returns a generic 429 when limited, otherwise null. Never throws: limiter faults must not open or break login. */
export function guardAuthRoute(
  request: Request, route: AuthRoute, env: Record<string, string | undefined>, limiter: AuthAbuseLimiter = sharedLimiter(),
): Response | null {
  let decision: Decision;
  const ingress = parseTrustedIngress(env);
  if (!ingress) warnAggregateOnly();
  try { decision = limiter.check(route, clientKey(request, ingress)); }
  catch { return null; }
  if (decision.allow) return null;
  return new Response("Too many sign-in attempts. Please wait a moment and try again.", {
    status: 429,
    headers: {
      "retry-after": String(decision.retryAfterSeconds),
      "cache-control": "private, no-store, max-age=0",
      "content-type": "text/plain; charset=utf-8",
      "x-content-type-options": "nosniff",
    },
  });
}
