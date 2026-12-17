import { SetMetadata, createParamDecorator, ExecutionContext } from '@nestjs/common';

export type Role = 'rider' | 'driver' | 'support' | 'finance' | 'admin' | 'business' | 'partner';

/** Who is calling. Always taken from the verified token, never from the request body or URL. */
export interface Principal {
  id: string;
  kind: 'user' | 'staff';
  role: Role;
  /** A team member still on the one-time password they were given: they may do nothing but choose their own (routes marked AllowWhilePasswordChange). */
  mustChangePassword?: boolean;
  /** When the access token was issued (ms). Tokens from before a "sign out everywhere" are refused. */
  issuedMs?: number;
  /** The login (one phone's sign-in) this token belongs to, so "this phone" can be told from the others. */
  familyId?: string;
}

export const IS_PUBLIC = 'isPublic';
export const ROLES = 'roles';
export const ALLOW_WHILE_PASSWORD_CHANGE = 'allowWhilePasswordChange';
export const SELF_SERVICE = 'selfService';
export const NO_PARTNER = 'noPartner';

/** Opt a route OUT of authentication. Everything else requires a valid access token. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Lets a team member who has not yet chosen their own password use this route (to see who they are, and to choose it). Every other route refuses them. */
export const AllowWhilePasswordChange = () => SetMetadata(ALLOW_WHILE_PASSWORD_CHANGE, true);
/**
 * Marks a route that only ever concerns the caller's own sign-in (who am I, choose my password, sign out). A read-only team member (partner) may use
 * these even though they are not GET; everything else a partner touches must be a GET that names 'partner' in its @Roles.
 */
export const SelfService = () => SetMetadata(SELF_SERVICE, true);
/**
 * Keeps a look-only partner out of a route they could otherwise read, because what it returns is too sensitive to show them (trip recordings, full exports).
 * A partner is also kept out of every route marked AuditReads (the ones that show a person's identity numbers, documents or home address).
 */
export const NoPartner = () => SetMetadata(NO_PARTNER, true);
/** Restrict a route (or a whole controller) to these roles. Without it, any signed-in caller may use the route. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): Principal => {
  return ctx.switchToHttp().getRequest().principal;
});

/** How a code reaches the person: a text to their phone, or an email to the address on their account. */
export type OtpChannel = 'sms' | 'email';

/** Sends the one-time code. `email` is the address to use when the channel is "email". */
export interface OtpSender {
  send(phone: string, code: string, channel: OtpChannel, email?: string): Promise<void>;
  /** False when codes cannot go by email (no Termii email configuration). Left out: assumed possible. */
  emailAvailable?(): boolean;
}
export const OTP_SENDER = Symbol('OTP_SENDER');

export const ACCESS_TOKEN_SECONDS = Number(process.env.ACCESS_TOKEN_SECONDS ?? 900);
export const USER_REFRESH_SECONDS = Number(process.env.USER_REFRESH_SECONDS ?? 30 * 86400);
export const STAFF_REFRESH_SECONDS = Number(process.env.STAFF_REFRESH_SECONDS ?? 12 * 3600);

/**
 * TEMPORARY testing switch. In test mode every code is 0000 and nothing is sent; in live mode codes are random six digits sent through the provider.
 * Left unset it is "test" on a developer's machine and in the tests, but "live" on a live service (NODE_ENV=production): forgetting the setting there
 * must never leave a fixed code that lets anyone in. Test mode on a live service has to be asked for in words, twice (see OtpService).
 * Read at call time so it can be flipped in tests.
 */
export const otpTestMode = () => (process.env.OTP_MODE ?? (process.env.NODE_ENV === 'production' ? 'live' : 'test')) !== 'live';
export const TEST_OTP_CODE = '0000';
export const otpCodeLength = () => (otpTestMode() ? TEST_OTP_CODE.length : 6);

/** What is known about the phone or browser a login starts on. For the account owner's device list and for recognising a phone that has passed a code check; never proof of identity. */
export interface SessionDevice {
  deviceId?: string | null;
  deviceName?: string | null;
  userAgent?: string | null;
  ip?: string | null;
  /** The login was started with a code, so a password alone is enough on this phone next time. */
  trusted?: boolean;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
}
