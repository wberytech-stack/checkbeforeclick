/** Pure, offline reading of a submitted link's own text for the investigation view (Gate 020P).
 * It never fetches, resolves or opens anything. It only splits the URL string the person submitted,
 * so every fact it returns is true of the text itself, not a claim about the destination. */
export type AzureLinkBreakdown = {
  /** Host name as the browser reads it (lower case; international names stay in their xn-- form). */
  host: string;
  /** The part of the host that decides which site the link reaches, worked out with common domain-ending rules. */
  mainDomain: string;
  /** Everything before the main domain, chosen by whoever owns it. Null when there is none. */
  prefix: string | null;
  scheme: "https" | "http";
  /** Path only; query values are never returned. */
  path: string;
  /** Up to 8 distinct query parameter names (never their values). */
  queryKeys: string[];
  /** True when any host label is an international name in its xn-- form. */
  international: boolean;
};

/** Second-level labels that country domains commonly sell under (example: co.uk, com.au, co.ae). */
const COUNTRY_SECOND_LEVEL = new Set(["co", "com", "net", "org", "gov", "edu", "ac", "sch", "mil", "ltd", "plc", "or", "ne", "go"]);
const MAX_PATH = 160;
const MAX_KEY = 40;

export function linkBreakdown(raw: string): AzureLinkBreakdown | null {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  let url: URL;
  try { url = new URL(raw.trim()); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  // IP literals and single-label hosts have no domain to explain.
  if (!host.includes(".") || host.includes(":") || /^\d+(\.\d+){3}$/.test(host)) return null;
  const labels = host.split(".");
  if (labels.some((label) => label.length === 0)) return null;
  const last = labels[labels.length - 1];
  const secondLast = labels[labels.length - 2];
  const take = labels.length >= 3 && last.length === 2 && COUNTRY_SECOND_LEVEL.has(secondLast) ? 3 : 2;
  const mainDomain = labels.slice(-take).join(".");
  const prefix = labels.length > take ? labels.slice(0, -take).join(".") : null;
  const path = url.pathname.length > MAX_PATH ? url.pathname.slice(0, MAX_PATH) + "…" : url.pathname;
  const queryKeys: string[] = [];
  for (const key of url.searchParams.keys()) {
    const clean = key.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, MAX_KEY);
    if (clean && !queryKeys.includes(clean)) queryKeys.push(clean);
    if (queryKeys.length >= 8) break;
  }
  return {
    host, mainDomain, prefix,
    scheme: url.protocol === "https:" ? "https" : "http",
    path, queryKeys,
    international: labels.some((label) => label.startsWith("xn--")),
  };
}
