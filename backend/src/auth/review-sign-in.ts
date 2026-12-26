import { normalisePhone } from './phone';

/**
 * Fixed sign-in codes for app store reviewers (Google Play, Apple). Reviewers cannot receive a text message on a Nigerian number, so the stores ask
 * for a number and code that always work. Set on the server only, never in git:
 *
 *   REVIEW_SIGN_IN=08000000101:482913,08000000102:715264
 *
 * Each entry is a phone number and the code it accepts. Only those numbers get a fixed code: everyone else still gets a real random code by text,
 * and the usual limits (requests per number, wrong guesses per code) apply to reviewer numbers too. A code must be as long as real codes and must not be
 * an easy guess (all one digit, or counting up or down). Entries that break these rules are ignored, and the server log says so.
 * Remove the variable once the stores have approved the apps.
 */
export interface ReviewSignIn { codes: Map<string, string>; rejected: string[] }

function easy(code: string): boolean {
  const d = [...code].map(Number);
  const step = d[1] - d[0];
  return d.every((x, i) => i === 0 || x - d[i - 1] === step) && Math.abs(step) <= 1;
}

export function reviewSignIn(codeLength: number, env: NodeJS.ProcessEnv = process.env): ReviewSignIn {
  const codes = new Map<string, string>();
  const rejected: string[] = [];
  for (const raw of (env.REVIEW_SIGN_IN ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const [rawPhone, code = '', ...rest] = raw.split(':').map((s) => s.trim());
    const phone = normalisePhone(rawPhone);
    const ok = phone && rest.length === 0 && /^\d+$/.test(code) && code.length === codeLength && !easy(code);
    if (ok) codes.set(phone, code);
    else rejected.push(phone ? `${phone.slice(0, 7)}…` : 'an entry that is not a valid number');
  }
  return { codes, rejected };
}
