import { COMMON_PASSWORDS } from './password-policy';

/** The shortest password a team member may choose (the admin portal shows the same rules; only this check counts). */
export const STAFF_PASSWORD_MIN = 8;
export const STAFF_PASSWORD_MAX = 200;

/**
 * What is wrong with a team member's new password, in plain words, or null when it is acceptable. Required: at least 8 characters, letters AND numbers,
 * and different from the password they have now. Refused: a well-known password, or one character repeated. Any other character (spaces and symbols too) is accepted.
 */
export function staffPasswordProblem(next: string, current?: string): string | null {
  if (next.length < STAFF_PASSWORD_MIN) return `use at least ${STAFF_PASSWORD_MIN} characters`;
  if (next.length > STAFF_PASSWORD_MAX) return `use at most ${STAFF_PASSWORD_MAX} characters`;
  if (!/[A-Za-z]/.test(next) || !/[0-9]/.test(next)) return 'use letters and numbers in the new password';
  if (COMMON_PASSWORDS.has(next.toLowerCase()) || /^(.)\1+$/.test(next)) return 'that password is too easy to guess; choose another';
  if (current !== undefined && next === current) return 'the new password must be different from the current one';
  return null;
}
