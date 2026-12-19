/** CheckBeforeClick brand mark (Gate 020P): a shield with a pointer, drawn in the sand-gold brand token. Decorative. */
export function BrandMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true" className="shrink-0 text-az-br">
      <path d="M16 3 5 7.5v8c0 6.8 4.6 11.6 11 13.5 6.4-1.9 11-6.7 11-13.5v-8L16 3Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="m13 11 8 6-3.6.8 2 4-1.8.9-2-4L13 21V11Z" fill="currentColor" />
    </svg>
  );
}

/** Product name lockup used by the landing page and the Security Center header. */
export function BrandLockup({ caption }: { caption?: string }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <BrandMark />
      <span className="flex flex-col leading-tight">
        <span className="text-base font-bold tracking-tight text-az-tx">CheckBeforeClick</span>
        {caption && <span className="text-[11px] font-medium text-az-mu">{caption}</span>}
      </span>
    </span>
  );
}
