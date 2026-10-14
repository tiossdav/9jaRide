import { SetMetadata, createParamDecorator, ExecutionContext } from '@nestjs/common';

export type Role = 'rider' | 'driver' | 'support' | 'finance' | 'admin' | 'business';

/** Who is calling. Always taken from the verified token, never from the request body or URL. */
export interface Principal {
  id: string;
  kind: 'user' | 'staff';
  role: Role;
}

export const IS_PUBLIC = 'isPublic';
export const ROLES = 'roles';

/** Opt a route OUT of authentication. Everything else requires a valid access token. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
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
 * TEMPORARY testing switch. While no SMS provider is connected, OTP_MODE is "test" (the default): every code is
 * 0000 and nothing is sent. Once a provider is wired into OTP_SENDER, set OTP_MODE=live and codes become random six
 * digits again; the sign-in and sign-up flow is the same either way. Read at call time so it can be flipped in tests.
 */
export const otpTestMode = () => (process.env.OTP_MODE ?? 'test') !== 'live';
export const TEST_OTP_CODE = '0000';
export const otpCodeLength = () => (otpTestMode() ? TEST_OTP_CODE.length : 6);

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
}
