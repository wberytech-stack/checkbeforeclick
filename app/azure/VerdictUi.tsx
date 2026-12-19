import type { AzureVerdictKind } from "../../src/client/azureVerdictUi";

/** Text and fill classes per verdict kind. Every use also shows an icon and words, never colour alone. */
export const VERDICT_TONE: Record<AzureVerdictKind, { text: string; soft: string }> = {
  dangerous: { text: "text-az-dg", soft: "bg-az-dg-bg" },
  caution: { text: "text-az-ct", soft: "bg-az-ct-bg" },
  unconfirmed: { text: "text-az-nt", soft: "bg-az-nt-bg" },
  unavailable: { text: "text-az-nt", soft: "bg-az-nt-bg" },
  checking: { text: "text-az-cy", soft: "bg-az-cy-bg" },
};

/** Inline stroke icons (no icon-library dependency), decorative: the label always carries the meaning. */
export function VerdictIcon({ kind, size = 16, strokeWidth = 2.2 }: { kind: AzureVerdictKind; size?: number; strokeWidth?: number }) {
  const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth,
    strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true, className: "shrink-0" };
  switch (kind) {
    case "dangerous":
      return <svg {...common}><path d="M8 2h8l6 6v8l-6 6H8l-6-6V8l6-6Z" /><path d="m9 9 6 6M15 9l-6 6" /></svg>;
    case "caution":
      return <svg {...common}><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /><path d="M12 9v4M12 17h.01" /></svg>;
    case "unconfirmed":
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7M12 17h.01" /></svg>;
    case "unavailable":
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="m5.7 5.7 12.6 12.6" /></svg>;
    case "checking":
      return <svg {...common} strokeDasharray="3 3"><circle cx="12" cy="12" r="9" /></svg>;
  }
}

/** Compact chip for tables and lists. */
export function VerdictChip({ kind, label }: { kind: AzureVerdictKind; label: string }) {
  const tone = VERDICT_TONE[kind];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${tone.soft} ${tone.text}`}>
      <VerdictIcon kind={kind} size={13} strokeWidth={2.4} />{label}
    </span>
  );
}
