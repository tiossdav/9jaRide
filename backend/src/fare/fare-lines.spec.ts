import { withStandardLines } from './fare-lines';

const base = [
  { kind: 'service', label: 'Booking Fee', amountKobo: 100_000 }, { kind: 'distance', label: 'Distance fee', amountKobo: 1 }, { kind: 'time', label: 'Time fee', amountKobo: 1 },
  { kind: 'waiting', label: 'Waiting fee', amountKobo: 0 }, { kind: 'tax', label: 'LSG Tax', amountKobo: 3000 },
];

describe('withStandardLines', () => {
  it('adds a stopover and a toll line at 0 when the trip had none, before the tax', () => {
    const out = withStandardLines(base);
    expect(out.map((l) => l.label)).toEqual(['Booking Fee', 'Distance fee', 'Time fee', 'Waiting fee', 'Stopover fee', 'Toll fee', 'LSG Tax']);
    expect(out.reduce((n, l) => n + l.amountKobo, 0)).toBe(base.reduce((n, l) => n + l.amountKobo, 0));
  });
  it('keeps the lines a trip really had, renaming only the stopover one', () => {
    const lines = [...base.slice(0, 4), { kind: 'stopover', label: 'Stopover waiting', amountKobo: 500 }, { kind: 'toll', label: 'Toll fee', amountKobo: 40_000 }, base[4]];
    const out = withStandardLines(lines);
    expect(out.map((l) => [l.label, l.amountKobo]).slice(4, 6)).toEqual([['Stopover fee', 500], ['Toll fee', 40_000]]);
    expect(out).toHaveLength(lines.length);
  });
});
