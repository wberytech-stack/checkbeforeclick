/** Hand-off of a link typed on the landing page to the Security Center (Gate 020P).
 * The link travels in the URL fragment, which browsers never send to the server, and survives the sign-in
 * round trip in sessionStorage for this tab only. It only pre-fills the form; nothing is submitted for the person. */
import { validateSubmittedUrl } from "./azureScanUi";

export const PENDING_CHECK_HASH = "check";
export const PENDING_CHECK_KEY = "cbc.pendingCheck";

/** Reads `#check=<encoded link>`; returns the validated link or null. */
export function readPendingCheckHash(hash: string): string | null {
  if (typeof hash !== "string" || hash.length > 8192) return null;
  const prefix = `#${PENDING_CHECK_HASH}=`;
  if (!hash.startsWith(prefix)) return null;
  let decoded: string;
  try { decoded = decodeURIComponent(hash.slice(prefix.length)); } catch { return null; }
  return validateSubmittedUrl(decoded);
}

/** Re-validates a stored value; anything unexpected is ignored. */
export function readPendingCheckStored(value: string | null): string | null {
  return typeof value === "string" ? validateSubmittedUrl(value) : null;
}
