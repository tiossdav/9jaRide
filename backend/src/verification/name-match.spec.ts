import { matchNames } from './name-match';

describe('matchNames', () => {
  const rec = { firstName: 'Ada', lastName: 'Okafor' };

  it('matches the same name in either order', () => {
    expect(matchNames('Ada Okafor', rec)).toBe('match');
    expect(matchNames('Okafor Ada', rec)).toBe('match');
    expect(matchNames('OKAFOR, Ada', rec)).toBe('match');
  });

  it('ignores a middle name on either side, case, accents and punctuation', () => {
    expect(matchNames('Ada Chinwe Okafor', rec)).toBe('match');
    expect(matchNames('ada okafor', { firstName: 'Ada', lastName: 'Okafor' })).toBe('match');
    expect(matchNames('Ada Chinwe Okafor', { firstName: 'Ada Chinwe', lastName: 'Okafor' })).toBe('match');
    expect(matchNames('Adé Okafór', { firstName: 'Ade', lastName: 'Okafor' })).toBe('match');
    expect(matchNames("Ada O'Kafor-Eze", { firstName: 'Ada', lastName: 'Eze' })).toBe('match');
  });

  it('forgives one typo in a longer word but not in a short one', () => {
    expect(matchNames('Adeyemi Bello', { firstName: 'Adeyemy', lastName: 'Bello' })).toBe('match');
    expect(matchNames('Ade Bello', { firstName: 'Ada', lastName: 'Bello' })).toBe('partial');
  });

  it('says partial when only one of the two names is found, mismatch when neither', () => {
    expect(matchNames('Ada Nwosu', rec)).toBe('partial');
    expect(matchNames('Okafor', rec)).toBe('partial');
    expect(matchNames('Chidi Eze', rec)).toBe('mismatch');
    expect(matchNames('', rec)).toBe('mismatch');
  });

  it('does not match an empty record name', () => {
    expect(matchNames('Ada Okafor', { firstName: '', lastName: '' })).toBe('mismatch');
  });
});
