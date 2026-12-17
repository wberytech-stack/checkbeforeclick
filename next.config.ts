import type { NextConfig } from "next";

// Browser hardening for the Azure-only image. Scoped to CBC_AZURE_ONLY_MODE (set at
// build time in Dockerfile.azure-web) so the legacy Vercel/Supabase build is unchanged.
// 'unsafe-inline' is required for Next's inline bootstrap scripts and styles; all other
// sources are restricted to this origin, framing and plugins are denied.
const azureSecurityHeaders = [
  { key: "Content-Security-Policy", value: [
    "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:", "font-src 'self'", "connect-src 'self'", "object-src 'none'",
    "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
  ].join("; ") },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  // NOT "no-referrer": with it browsers send `Origin: null` on same-origin form POST navigations (the logout
  // form), which the CSRF check rightly rejects, so sign-out silently fails. "same-origin" still sends no
  // referrer cross-origin (for example to Entra) and keeps a real Origin for same-origin form posts.
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  // Gate 006B: emit .next/standalone (server.js + traced node_modules) for the
  // Azure Container Apps image. Vercel builds use their own output handling.
  output: "standalone",
  // Gate 004E step 2: the Azure-only app uses no next/image, so switch the Image Optimization
  // API off there. With images.unoptimized, Next answers every /_next/image request with 404
  // before the optimizer or sharp loads (next-server handleNextImageRequest). It blunts the
  // next image-optimizer advisories (GHSA alerts #79, #101, #132) until next is upgraded.
  // Evaluated at build time; Dockerfile.azure-web sets CBC_AZURE_ONLY_MODE=1 in its build stage.
  ...(process.env.CBC_AZURE_ONLY_MODE === "1" ? { images: { unoptimized: true } } : {}),
  async headers() {
    if (process.env.CBC_AZURE_ONLY_MODE !== "1") return [];
    return [{ source: "/:path*", headers: azureSecurityHeaders }];
  },
};

export default nextConfig;
