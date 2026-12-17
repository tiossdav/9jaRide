/**
 * What a rider's or driver's password must be: long enough to resist guessing, not a well-known one, and not their own number. It is checked on the server
 * (the app may show the same hints, but only this check counts). Staff passwords have their own rule (staff-password.ts).
 */
export const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password123', '1234567890', '12345678910', 'qwertyuiop', 'qwerty12345', 'iloveyou123', 'abcdefghij', 'abc1234567',
  'welcome123', 'admin12345', 'password1', 'qwerty123', 'admin1234', 'welcome1', 'abc12345', '12345678a', 'a1234567', '9jaride1', 'letmein123', '0123456789', '9jaride123', 'ninejaride', 'nigeria123', 'lagos12345', 'football123',
]);

/** Returns what is wrong with the password in plain words, or null when it is acceptable. */
export function passwordProblem(password: string, phone?: string | null): string | null {
  if (password.length < 10) return 'Use at least 10 characters.';
  if (password.length > 128) return 'Use at most 128 characters.';
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return 'Use both letters and numbers.';
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower) || /^(.)\1+$/.test(password)) return 'That password is too easy to guess. Choose another.';
  const digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length >= 7 && password.replace(/\D/g, '').includes(digits.slice(-10))) return 'Do not use your phone number in your password.';
  return null;
}
