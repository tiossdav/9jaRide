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

/* Small line icons for the strip under the hero. They take their colour from the text around them (currentColor). */
type S = { size?: number };
const line = { fill: "none", stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round" } as const;

export function ShieldCheckIcon({ size = 18 }: S) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...line} aria-hidden="true">
      <path d="M12 3l7 3v5.5c0 4.3-2.8 7.6-7 9.5-4.2-1.9-7-5.2-7-9.5V6z" />
      <path d="M8.8 12.2l2.2 2.2 4.2-4.4" />
    </svg>
  );
}

export function WalletIcon({ size = 18 }: S) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...line} aria-hidden="true">
      <path d="M4 7.5A2.5 2.5 0 016.5 5H18v3" />
      <path d="M4 7.5V17a2 2 0 002 2h12.5a1.5 1.5 0 001.5-1.5V9.5A1.5 1.5 0 0018.5 8H6.5A2.5 2.5 0 014 7.5z" />
      <path d="M16 13.5h.01" />
    </svg>
  );
}

export function CalendarIcon({ size = 18 }: S) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...line} aria-hidden="true">
      <rect x="4" y="5.5" width="16" height="14" rx="2.5" />
      <path d="M8 3.5v4M16 3.5v4M4 10h16" />
      <path d="M12 13.5v2.5l1.6 1" />
    </svg>
  );
}

export function ReceiptIcon({ size = 18 }: S) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...line} aria-hidden="true">
      <path d="M6 3.5h12v17l-2.2-1.5-1.9 1.5-1.9-1.5-1.9 1.5L8.2 19 6 20.5z" />
      <path d="M9 8.5h6M9 12h6M9 15.5h3" />
    </svg>
  );
}

export function LifebuoyIcon({ size = 18 }: S) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...line} aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="3.4" />
      <path d="M6 6l3.6 3.6M18 6l-3.6 3.6M6 18l3.6-3.6M18 18l-3.6-3.6" />
    </svg>
  );
}
