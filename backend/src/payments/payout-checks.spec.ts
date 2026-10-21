import { namesAgree, payoutLimitMessage, payoutLimits } from './payout-checks';

describe('does the bank account name look like the driver\'s own', () => {
  it('ignores the order of the names, capitals, middle names and titles', () => {
    expect(namesAgree('Chinedu Okafor', 'OKAFOR CHINEDU EMMANUEL')).toBe(true);
    expect(namesAgree('Chinedu Okafor', 'Mr. Chinedu Okafor')).toBe(true);
    expect(namesAgree('Ngozi Adaeze Eze', 'EZE NGOZI')).toBe(true);
  });

  it('copes with accents, tone and dot-below marks, and punctuation', () => {
    expect(namesAgree('Ọlá Adébáyọ̀', 'OLA ADEBAYO')).toBe(true);
    expect(namesAgree('José Álvarez', 'JOSE ALVAREZ')).toBe(true);
    // an apostrophe splits a word in two, but the other words still agree
    expect(namesAgree("Mary-Ann O'Neil", 'MARY ANN ONEIL')).toBe(true);
  });

  it('does not accept one shared word when both names have more', () => {
    expect(namesAgree('Chinedu Okafor', 'Chinedu Eze')).toBe(false);
    expect(namesAgree('Chinedu Okafor', 'Okafor Ventures Ltd')).toBe(false);
  });

  it('treats a company, or someone else, as different', () => {
    expect(namesAgree('Chinedu Okafor', 'ABC TRANSPORT SERVICES')).toBe(false);
  });

  it('accepts a single shared word only when a name has no more than one', () => {
    expect(namesAgree('Emeka', 'EMEKA OKAFOR')).toBe(true);
    expect(namesAgree('J. Smith', 'John Smith')).toBe(true); // an initial alone is not a word
  });

  it('says no when there is nothing to compare', () => {
    expect(namesAgree('', 'Chinedu Okafor')).toBe(false);
    expect(namesAgree('Chinedu Okafor', '   ')).toBe(false);
  });
});

describe('payout ceilings', () => {
  it('allows 3 waiting at once and no daily ceiling unless one is set', () => {
    expect(payoutLimits({})).toEqual({ maxOpen: 3, dailyKobo: 0 });
    expect(payoutLimits({ PAYOUT_MAX_OPEN: '5', PAYOUT_DAILY_LIMIT_KOBO: '50000000' } as NodeJS.ProcessEnv)).toEqual({ maxOpen: 5, dailyKobo: 50_000_000 });
  });

  it('turns a ceiling off with 0, and ignores nonsense', () => {
    expect(payoutLimits({ PAYOUT_MAX_OPEN: '0' } as NodeJS.ProcessEnv).maxOpen).toBe(0);
    expect(payoutLimits({ PAYOUT_MAX_OPEN: 'lots', PAYOUT_DAILY_LIMIT_KOBO: '-5' } as NodeJS.ProcessEnv)).toEqual({ maxOpen: 3, dailyKobo: 0 });
    expect(payoutLimits({ PAYOUT_MAX_OPEN: '2.5' } as NodeJS.ProcessEnv).maxOpen).toBe(3);
  });

  const limits = { maxOpen: 3, dailyKobo: 10_000_000 };

  it('says nothing inside the limits', () => {
    expect(payoutLimitMessage(limits, 2, 4_000_000, 5_000_000)).toBeNull();
    expect(payoutLimitMessage({ maxOpen: 0, dailyKobo: 0 }, 99, 999_999_999, 1)).toBeNull();
  });

  it('asks the driver to wait when too many are waiting', () => {
    expect(payoutLimitMessage(limits, 3, 0, 100)).toMatch(/already have 3 withdrawals waiting/);
    expect(payoutLimitMessage({ maxOpen: 1, dailyKobo: 0 }, 1, 0, 100)).toMatch(/already have 1 withdrawal waiting/);
  });

  it('says how much more can be asked for in a day, in naira', () => {
    expect(payoutLimitMessage(limits, 0, 4_000_000, 7_000_000)).toBe('You can withdraw up to ₦100,000 in a day. You can ask for ₦60,000 more now, or the rest later.');
    expect(payoutLimitMessage(limits, 0, 10_000_000, 100)).toMatch(/reached the most you can withdraw in a day \(₦100,000\)/);
  });
});
