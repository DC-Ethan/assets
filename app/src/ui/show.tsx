export function shown(value: string, mask: boolean): string {
  return mask ? "****" : value;
}

export function tone(value: number | null): string {
  if (value == null || Math.abs(value) < 0.005) return "text-ink";
  return value > 0 ? "text-up" : "text-down";
}

export function EyeButton({ masked, onToggle }: { masked: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="inline-flex size-10 items-center justify-center rounded-full text-muted hover:bg-white" aria-pressed={masked} aria-label={masked ? "显示金额和收益" : "隐藏金额和收益"} onClick={onToggle}>
      {masked ? (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <path d="M3 3l18 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M10.5 6.2A10 10 0 0 1 12 6c5.5 0 9.5 4.2 10.5 6-.4.7-1.2 1.8-2.3 2.9M6.1 6.1C4 7.4 2.4 9.3 1.5 12c1 1.8 5 6 10.5 6 1.5 0 2.9-.3 4.1-.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
          <path d="M1.5 12C2.5 8.2 6.5 4 12 4s9.5 4.2 10.5 8c-1 3.8-5 8-10.5 8S2.5 15.8 1.5 12Z" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      )}
    </button>
  );
}
