/** Pure client helpers for the Azure session indicator. No DOM, no network. */
export type AzureAuthState = "checking" | "signed_in" | "signed_out" | "unknown";

/** The signed-in person's own display values (Gate 020O). Either may be null. */
export type AzureSessionAccount = { name: string | null; email: string | null };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const sameKeys = (v: Record<string, unknown>, keys: string[]) => {
  const own = Object.keys(v).sort();
  return own.length === keys.length && own.every((k, i) => k === [...keys].sort()[i]);
};
const displayValue = (v: unknown, max: number) => v === null || (typeof v === "string" && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v));

/** Strict account parse: exactly { name, email }, each a short string or null. Anything else is null. */
export function parseSessionAccount(body: unknown): AzureSessionAccount | null {
  if (!isRecord(body) || !sameKeys(body, ["authenticated", "account"]) || body.authenticated !== true || !isRecord(body.account)) return null;
  const a = body.account;
  if (!sameKeys(a, ["name", "email"]) || !displayValue(a.name, 200) || !displayValue(a.email, 320)) return null;
  return { name: a.name as string | null, email: a.email as string | null };
}

/**
 * Strict parse. Signed out is exactly { authenticated: false }; signed in is exactly { authenticated: true } or
 * { authenticated: true, account: { name, email } }. Anything else is "unknown", never "signed_out".
 */
export function parseSessionStatus(body: unknown): "signed_in" | "signed_out" | "unknown" {
  if (!isRecord(body)) return "unknown";
  if (sameKeys(body, ["authenticated"])) {
    return body.authenticated === true ? "signed_in" : body.authenticated === false ? "signed_out" : "unknown";
  }
  if (sameKeys(body, ["authenticated", "account"])) return parseSessionAccount(body) ? "signed_in" : "unknown";
  return "unknown";
}

/** Up to two letters for the avatar: from the name's words, else the email's local part, else "?". */
export function accountInitials(account: AzureSessionAccount | null): string {
  const words = (account?.name ?? "").split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean);
  if (words.length >= 2) return (Array.from(words[0])[0] + Array.from(words[words.length - 1])[0]).toUpperCase();
  if (words.length === 1) return Array.from(words[0]).slice(0, 2).join("").toUpperCase();
  const local = (account?.email ?? "").split("@")[0].replace(/[^\p{L}\p{N}]/gu, "");
  return local ? Array.from(local).slice(0, 2).join("").toUpperCase() : "?";
}

/** Map an HTTP status and (optional) body to the next state. A transient failure keeps the previous known state. */
export function nextAuthState(previous: AzureAuthState, status: number, body: unknown): AzureAuthState {
  if (status === 401) return "signed_out";
  if (status !== 200) return previous === "checking" ? "unknown" : previous;
  const parsed = parseSessionStatus(body);
  return parsed === "unknown" ? (previous === "checking" ? "unknown" : previous) : parsed;
}

/** True only when a previously signed-in browser has just been found signed out (expiry or revocation). */
export function sessionJustEnded(previous: AzureAuthState, next: AzureAuthState): boolean {
  return previous === "signed_in" && next === "signed_out";
}
