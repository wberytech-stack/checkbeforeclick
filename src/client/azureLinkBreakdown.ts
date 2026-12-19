/** Pure, offline reading of a submitted link's own text for the investigation view (Gate 020P).
 * It never fetches, resolves or opens anything. It only splits the URL string the person submitted,
 * so every fact it returns is true of the text itself.
 *
 * It deliberately does NOT infer a "main" or "registrable" domain: without a maintained public suffix list
 * (a dependency decision for a separate gate), a guess would be wrong for shared hosting such as
 * tenant.github.io or tenant.azurewebsites.net, and in a security product that is a false ownership cue. */
export type AzureLinkBreakdown = {
  /** Full host name as the browser reads it (lower case; international names stay in their xn-- form). */
  host: string;
  scheme: "https" | "http";
  /** Path only; query values are never returned. */
  path: string;
  /** Up to 8 distinct query parameter names (never their values). */
  queryKeys: string[];
  /** True when any host label is an international name in its xn-- form. */
  international: boolean;
};

const MAX_PATH = 160;
const MAX_KEY = 40;

export function linkBreakdown(raw: string): AzureLinkBreakdown | null {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  let url: URL;
  try { url = new URL(raw.trim()); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  // IP literals and single-label hosts are rejected before a scan is created; never explain them here.
  if (!host.includes(".") || host.includes(":") || /^\d+(\.\d+){3}$/.test(host)) return null;
  const labels = host.split(".");
  if (labels.some((label) => label.length === 0)) return null;
  const path = url.pathname.length > MAX_PATH ? url.pathname.slice(0, MAX_PATH) + "…" : url.pathname;
  const queryKeys: string[] = [];
  for (const key of url.searchParams.keys()) {
    const clean = key.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, MAX_KEY);
    if (clean && !queryKeys.includes(clean)) queryKeys.push(clean);
    if (queryKeys.length >= 8) break;
  }
  return {
    host,
    scheme: url.protocol === "https:" ? "https" : "http",
    path, queryKeys,
    international: labels.some((label) => label.startsWith("xn--")),
  };
}
