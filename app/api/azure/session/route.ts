/** Azure-only session status; no Supabase access. */
import "server-only";
import { runAzureSessionStatusRoute } from "../../../../src/server/auth/azureSessionStatusRoute";
import { withPgTransaction } from "../../../../src/server/db/postgres";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return runAzureSessionStatusRoute(request, { transaction: withPgTransaction });
}
