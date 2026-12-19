import { NextResponse, type NextRequest } from "next/server"
import { classifyAzureWebPath } from "./src/security/azureWebRouting"

// CheckBeforeClick is a deliberately small allowlisted Azure application (Gate 020R removed the
// legacy Supabase/Inngest app). Every path outside the allowlist fails closed with 404.
export async function proxy(request: NextRequest) {
  const decision = classifyAzureWebPath(request.nextUrl.pathname)
  // "/" is redirected by app/page.tsx with a relative Location. Never build an
  // absolute URL from request.url here: behind the reverse proxy it is the
  // container bind origin (0.0.0.0:3000), not the public site origin.
  if (decision === "deny") {
    return new NextResponse("Not Found", {
      status: 404,
      headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
    })
  }
  return NextResponse.next()
}

export const config = {
  matcher: [
    // Exclude only static framework assets and liveness. Extension-based exclusions would
    // let a dynamic API route ending in .json/.js bypass the allowlist.
    // /_next/image is NOT excluded (Gate 004E step 2): the allowlist must deny it.
    "/((?!_next/static|favicon.ico|api/healthz$).*)",
  ],
}
