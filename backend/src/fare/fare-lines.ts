export interface ShownLine { kind: string; label: string; amountKobo: number }

/**
 * The fare as it is shown to a rider or a driver: every part of the fare has its line, so a trip with no toll and no stopover shows them at ₦0.00
 * instead of leaving them out. The lines are only added for display (a zero changes no total, and nothing stored is touched), so older trips show them too.
 */
export function withStandardLines<T extends ShownLine>(lines: T[]): T[] {
  const out: T[] = lines.map((l) => (l.kind === 'stopover' ? { ...l, label: 'Stopover fee' } : l));
  const at = (kind: string) => out.findIndex((l) => l.kind === kind);
  const before = () => { const i = out.findIndex((l) => l.kind === 'parking' || l.kind === 'tax'); return i < 0 ? out.length : i; };
  if (at('stopover') < 0) out.splice(before(), 0, { kind: 'stopover', label: 'Stopover fee', amountKobo: 0 } as T);
  if (at('toll') < 0) out.splice(before(), 0, { kind: 'toll', label: 'Toll fee', amountKobo: 0 } as T);
  return out;
}
