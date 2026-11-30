/** Pure client helpers for the Azure session indicator. No DOM, no network. */
export type AzureAuthState = "checking" | "signed_in" | "signed_out" | "unknown";

/** Strict parse: only an exact boolean body counts. Anything else is "unknown", never "signed_out". */
export function parseSessionStatus(body: unknown): "signed_in" | "signed_out" | "unknown" {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return "unknown";
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== "authenticated") return "unknown";
  const value = (body as { authenticated: unknown }).authenticated;
  return value === true ? "signed_in" : value === false ? "signed_out" : "unknown";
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
