import { outcomeOf, redact } from './audit';

describe('audit redaction', () => {
  it('never keeps passwords, tokens, codes or private identifiers, whatever the value', () => {
    const out = redact({ email: 'a@b.test', password: 'hunter2', newPassword: 'x', refreshToken: 'abc', otp: '1234', code: '0000', nin: '12345678901', licenceNumber: 'L1', dateOfBirth: '1990-01-01', cardNumber: '4111', accountNumber: '0123456789', role: 'support' }) as Record<string, unknown>;
    expect(out).toMatchObject({ email: 'a@b.test', role: 'support' });
    for (const k of ['password', 'newPassword', 'refreshToken', 'otp', 'code', 'nin', 'licenceNumber', 'dateOfBirth', 'cardNumber', 'accountNumber']) expect(out[k]).toBe('[redacted]');
    expect(JSON.stringify(out)).not.toMatch(/hunter2|12345678901|4111|0123456789/);
  });

  it('keeps only the size of lists and nested objects, and cuts long text', () => {
    const out = redact({ ids: [1, 2, 3], nested: { password: 'p', a: 1 }, note: 'x'.repeat(500) }) as any;
    expect(out.ids).toBe('[list of 3]');
    expect(out.nested).toBe('[object with 2 fields]');
    expect(out.note.length).toBeLessThanOrEqual(201);
  });

  it('is safe on anything: nothing, a string, a list', () => {
    expect(redact(undefined)).toBeUndefined();
    expect(redact('text')).toBe('text');
    expect(redact([1, 2])).toBe('[list of 2]');
  });

  it('collapses a huge body to its field names', () => {
    const big: Record<string, string> = {};
    for (let i = 0; i < 29; i++) big['field' + i] = 'y'.repeat(190);
    const out = redact(big) as any;
    expect(out.truncated).toBe(true);
    expect(out.keys.length).toBeLessThanOrEqual(30);
  });

  it('names the outcome', () => {
    expect(outcomeOf(200)).toBe('ok');
    expect(outcomeOf(403)).toBe('denied');
    expect(outcomeOf(401)).toBe('denied');
    expect(outcomeOf(500)).toBe('error');
    expect(outcomeOf(404)).toBe('error');
  });
});
