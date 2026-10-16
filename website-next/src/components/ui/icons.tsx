type P = { size?: number; color?: string; sw?: number };

export function CarIcon({ size = 18, color = "#021006", sw = 2.2 }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 11l1.6-4.4A2 2 0 018.5 5h7a2 2 0 011.9 1.6L19 11" />
      <path d="M3 16v-3a2 2 0 012-2h14a2 2 0 012 2v3" />
      <path d="M5 16v2M19 16v2M7.5 14.5h.01M16.5 14.5h.01" />
    </svg>
  );
}

export function Tick({ size = 13, color = "#01FF07", sw = 3 }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12l5 5 9-10" />
    </svg>
  );
}

export function Arrow() {
  return (
    <span className="arr" aria-hidden="true">
      &rarr;
    </span>
  );
}
