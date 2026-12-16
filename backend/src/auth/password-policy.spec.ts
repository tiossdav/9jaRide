import { passwordProblem } from './password-policy';

describe('rider and driver password rules', () => {
  it('accepts a long password with letters and numbers', () => {
    expect(passwordProblem('blue tomato 4821 river', '+2348031234567')).toBeNull();
  });
  it('refuses short, plain-letters, plain-numbers and well-known passwords', () => {
    expect(passwordProblem('abc123')).toMatch(/at least 10/);
    expect(passwordProblem('onlylettersherexx')).toMatch(/letters and numbers/);
    expect(passwordProblem('12345678901234')).toMatch(/letters and numbers/);
    expect(passwordProblem('Password123')).toMatch(/too easy/);
    expect(passwordProblem('aaaaaaaaaaaa')).toMatch(/letters and numbers|too easy/);
  });
  it('refuses a password that holds the person\'s own number', () => {
    expect(passwordProblem('call8031234567now', '+2348031234567')).toMatch(/phone number/);
  });
  it('refuses a very long one', () => {
    expect(passwordProblem('a1'.repeat(80))).toMatch(/at most 128/);
  });
});
