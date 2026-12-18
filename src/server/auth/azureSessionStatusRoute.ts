/**
 * Browser-readable Azure session status for the Security Center.
 *
 * Returns whether the opaque session cookie currently resolves to a live
 * (unexpired, unrevoked, member-checked) session and, for a live session only,
 * the signed-in person's OWN display name and email so the header can show who
 * is signed in (Gate 020O). Both are read in the same tenant-scoped transaction
 * under row-level security (users: tenant check; user_identities: self only),
 * keyed by the DB-derived user ID; nothing new is stored. It never returns user,
 * organization or identity IDs, role, issuer, subject, expiry instants or
 * digests. Storage failures are 503 so the UI can tell "signed out" from "could
 * not check" and never invents a signed-out state from an outage.
 */
import "server-only";
import {
  withAzureTenantSession,
  type AzureTenantSessionDependencies,
} from "./azureTenantSession";

const HEADERS = {
  "cache-control": "private, no-store, max-age=0",
  "vary": "Cookie",
  "x-content-type-options": "nosniff",
};

// The person's own profile, newest identity first. RLS limits both tables to the session's tenant and user.
const ACCOUNT_SQL =
  "SELECT u.full_name AS name, i.email AS email FROM public.users u " +
  "LEFT JOIN LATERAL (SELECT ui.email FROM public.user_identities ui WHERE ui.user_id = u.id " +
  "ORDER BY ui.last_sign_in_at DESC LIMIT 1) i ON true WHERE u.id = $1";

export type AzureSessionAccount = { name: string | null; email: string | null };

function clean(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return text.length > 0 && text.length <= max ? text : null;
}

/** Display-only values; anything unexpected becomes null rather than an error. */
export function toSessionAccount(rows: ReadonlyArray<Record<string, unknown>> | undefined): AzureSessionAccount {
  const row = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
  const email = clean(row?.email, 320);
  return {
    name: clean(row?.name, 200),
    email: email && /^[^@\s]+@[^@\s]+$/.test(email) ? email : null,
  };
}

function respond(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: HEADERS });
}

export async function runAzureSessionStatusRoute(
  request: Request,
  deps: AzureTenantSessionDependencies,
): Promise<Response> {
  if (request.method !== "GET") return respond(405, { error: "Method not allowed" });
  // No query or fragment is accepted, including organization or role hints.
  const url = new URL(request.url);
  if (url.pathname !== "/api/azure/session" || url.search || url.hash) {
    return respond(400, { error: "Invalid session request" });
  }
  try {
    const result = await withAzureTenantSession(
      request.headers.get("cookie"),
      deps,
      async (client, session) => toSessionAccount((await client.query(ACCOUNT_SQL, [session.userId])).rows),
    );
    return respond(200, result.authenticated
      ? { authenticated: true, account: result.value }
      : { authenticated: false });
  } catch {
    return respond(503, { error: "Session status temporarily unavailable" });
  }
}
