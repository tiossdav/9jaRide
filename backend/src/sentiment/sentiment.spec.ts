import { analyse } from './sentiment';

describe('sentiment: who the support team should answer first', () => {
  it('marks complaints negative and praise positive, in English and Pidgin', () => {
    expect(analyse('The driver was rude and very late').label).toBe('negative');
    expect(analyse('Excellent trip, polite and friendly driver, thank you').label).toBe('positive');
    expect(analyse('This driver na wahala, he dey cheat me').label).toBe('negative');
    expect(analyse('Oshey, nice and sharp').label).toBe('positive');
    expect(analyse('I took a trip to Yaba').label).toBe('neutral');
    expect(analyse('').label).toBe('neutral');
    expect(analyse(null).label).toBe('neutral');
  });

  it('reads "not good" the other way round', () => {
    expect(analyse('the car was not clean').label).toBe('negative');
    expect(analyse('he was not rude at all').label).toBe('positive');
    expect(analyse('never late, never rude').label).toBe('positive');
  });

  it('flags words about harm or danger as urgent, however the rest reads', () => {
    const r = analyse('He threatened me and touched me, I felt unsafe. Otherwise a good car.');
    expect(r).toMatchObject({ label: 'negative', urgent: true });
    expect(r.reasons).toEqual(expect.arrayContaining(['threatened', 'touched me']));
    expect(analyse('He harassed me for my number').urgent).toBe(true);
    expect(analyse('Nice trip, smooth ride').urgent).toBe(false);
  });

  it('lets the stars have the last word on unhappiness, and keeps why', () => {
    expect(analyse('', { stars: 1 }).label).toBe('negative');
    expect(analyse('ok', { stars: 2 }).label).toBe('negative');
    expect(analyse('', { stars: 5 }).label).toBe('positive');
    expect(analyse('Terrible, rude', { stars: 5 }).label).toBe('negative'); // the words say otherwise
    expect(analyse('late and rude').reasons).toEqual(['late', 'rude']);
  });
});
