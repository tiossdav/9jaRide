/**
 * Money leaves the platform only after a second person approves it, so that person is the last line of defence against a stolen sign-in emptying a driver's
 * wallet into someone else's account. These are the facts that person is shown next to the amount, and the two ceilings that stop a requester from flooding
 * the queue or splitting one large withdrawal into many small ones. The signs inform the approver; they never block a request on their own.
 */

const TITLES = new Set(['mr', 'mrs', 'miss', 'ms', 'dr', 'prof', 'chief', 'engr', 'sir', 'madam', 'alhaji', 'alhaja']);

const words = (name: string): string[] =>
  name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !TITLES.has(w));

/**
 * Does the name on the bank account look like the driver's own? Banks write names in any order, in capitals, with middle names and sometimes initials, so this
 * compares words, not the text: at least two words in common (or all of them when a name has fewer). A company account, or someone else's, does not agree.
 */
export function namesAgree(driverName: string, accountName: string): boolean {
  const mine = words(driverName);
  const theirs = new Set(words(accountName));
  if (!mine.length || !theirs.size) return false;
  const shared = mine.filter((w) => theirs.has(w)).length;
  return shared >= Math.min(2, mine.length, theirs.size);
}

export interface PayoutLimits {
  /** Most requests one driver may have waiting (not yet paid, refused or failed) at once. 0 = no limit. */
  maxOpen: number;
  /** Most one driver may ask for in any 24 hours, in kobo, requests that were refused or failed not counted. 0 = no limit. */
  dailyKobo: number;
}

const whole = (v: string | undefined, fallback: number) => (v !== undefined && v.trim() !== '' && Number.isSafeInteger(Number(v)) && Number(v) >= 0 ? Number(v) : fallback);

/** Read at the moment of use, so a change of setting needs a restart and nothing else. A daily ceiling is a business decision, so it is off until one is set. */
export function payoutLimits(env: NodeJS.ProcessEnv = process.env): PayoutLimits {
  return { maxOpen: whole(env.PAYOUT_MAX_OPEN, 3), dailyKobo: whole(env.PAYOUT_DAILY_LIMIT_KOBO, 0) };
}

const naira = (kobo: number) => '₦' + (kobo / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 });

/** What to tell the driver, or null when the request is within the limits. `openNow` and `askedToday` are what the driver already has. */
export function payoutLimitMessage(limits: PayoutLimits, openNow: number, askedTodayKobo: number, amountKobo: number): string | null {
  if (limits.maxOpen > 0 && openNow >= limits.maxOpen) {
    return `You already have ${openNow} withdrawal${openNow === 1 ? '' : 's'} waiting to be paid. Wait for one to finish, then ask again.`;
  }
  if (limits.dailyKobo > 0 && askedTodayKobo + amountKobo > limits.dailyKobo) {
    const left = Math.max(0, limits.dailyKobo - askedTodayKobo);
    return left > 0
      ? `You can withdraw up to ${naira(limits.dailyKobo)} in a day. You can ask for ${naira(left)} more now, or the rest later.`
      : `You have reached the most you can withdraw in a day (${naira(limits.dailyKobo)}). Try again later.`;
  }
  return null;
}
