/**
 * Every sign-in code limit in one place, all read from the environment at call time (so a test can change them, and a deploy can tune them
 * without a code change). A missing or nonsense value falls back to the default.
 *
 *   OTP_TTL_SECONDS       how long a code works                                   300  (5 minutes)
 *   OTP_MAX_ATTEMPTS      wrong guesses allowed per code, then it is dead         5
 *   OTP_COOLDOWN_SECONDS  minimum gap between two requests for the same number   60   (0 turns the gap off)
 *   OTP_LIMIT_15MIN       codes per number in any 15 minutes                       3
 *   OTP_LIMIT_HOUR        codes per number in any hour                             5
 *   OTP_LIMIT_DAY         codes per number in any day                              10
 *   OTP_LIMIT_IP_HOUR     codes per source address in any hour                     20
 *
 * The limits count every code for the number, whatever it was sent by (text or email), so changing channel cannot get around them.
 */
export interface OtpSettings {
  ttlSeconds: number;
  maxAttempts: number;
  cooldownSeconds: number;
  per15Min: number;
  perHour: number;
  perDay: number;
  ipPerHour: number;
}

function whole(value: string | undefined, fallback: number, min: number): number {
  const n = Number(value);
  return value !== undefined && value.trim() !== '' && Number.isInteger(n) && n >= min ? n : fallback;
}

export function otpSettings(env: NodeJS.ProcessEnv = process.env): OtpSettings {
  return {
    ttlSeconds: whole(env.OTP_TTL_SECONDS, 300, 30),
    maxAttempts: whole(env.OTP_MAX_ATTEMPTS, 5, 1),
    cooldownSeconds: whole(env.OTP_COOLDOWN_SECONDS, 60, 0),
    per15Min: whole(env.OTP_LIMIT_15MIN, 3, 1),
    perHour: whole(env.OTP_LIMIT_HOUR, 5, 1),
    perDay: whole(env.OTP_LIMIT_DAY, 10, 1),
    ipPerHour: whole(env.OTP_LIMIT_IP_HOUR, 20, 1),
  };
}
