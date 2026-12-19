/** One visual kind per truthful verdict state (Gate 020P). The wording itself stays in azureScanUi.scanPresentation
 * and azureHistoryUi.historyRiskLabel; this only picks the icon and colour family. Nothing here can read as "safe". */
export type AzureVerdictKind = "dangerous" | "caution" | "unconfirmed" | "unavailable" | "checking";

export function verdictKind(status: string, verdict: string | null): AzureVerdictKind {
  if (status === "pending" || status === "processing") return "checking";
  if (status !== "complete") return "unavailable";
  if (verdict === "dangerous") return "dangerous";
  if (verdict === "suspicious") return "caution";
  return "unconfirmed";
}

/** m:ss for the waiting state; clamps bad input to 0:00. */
export function formatElapsed(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}
