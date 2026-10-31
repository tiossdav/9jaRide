import { describe, expect, it } from 'vitest';
import { sentence, words } from './capitalize';

describe('capitalising as people type', () => {
  it('starts each word of a name in a capital and keeps what the person typed after that', () => {
    expect(words('ada obi')).toBe('Ada Obi');
    expect(words('mary-jane o\'neil')).toBe('Mary-Jane O\'Neil');
    expect(words('toyota corolla (silver)')).toBe('Toyota Corolla (Silver)');
    expect(words('McDonald')).toBe('McDonald');
    expect(words('ikeja GRA')).toBe('Ikeja GRA');
    expect(words('')).toBe('');
    expect(words('12 allen avenue')).toBe('12 Allen Avenue');
  });

  it('starts a note and each sentence in a capital', () => {
    expect(sentence('driver was late. rider called twice! then left')).toBe('Driver was late. Rider called twice! Then left');
    expect(sentence('first line\nsecond line')).toBe('First line\nSecond line');
    expect(sentence('paid via ref abc123')).toBe('Paid via ref abc123');
    expect(sentence('')).toBe('');
  });
});
