/**
 * Browser-readable Azure session status for the Security Center.
 *
 * Returns only whether the opaque session cookie currently resolves to a live
 * (unexpired, unrevoked, member-checked) session. It never returns identity,
 * organization, role, expiry instants or digests. Storage failures are 503 so
 * the UI can tell "signed out" from "could not check" and never invents a
 * signed-out state from an outage.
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
      async () => true,
    );
    return respond(200, { authenticated: result.authenticated });
  } catch {
    return respond(503, { error: "Session status temporarily unavailable" });
  }
}
