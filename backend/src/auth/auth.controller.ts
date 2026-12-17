import { Body, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { IsEmail, IsIn, IsOptional, IsString, IsUUID, Length, MaxLength, MinLength } from 'class-validator';
import { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { RateLimit } from '../common/rate-limit';
import { AllowWhilePasswordChange, CurrentUser, Principal, Public, Roles, SelfService } from './auth.types';
import { STAFF_PASSWORD_MIN } from './staff-password';
import { clearSessionCookie, forWebsite, isWebsite, readSessionCookie } from './web-session';

class RequestOtpDto {
  @IsString() @MaxLength(20) phone!: string;
  /** "email" sends the code to the address saved on the account (signing in only). Never falls back to a text. */
  @IsOptional() @IsIn(['sms', 'email']) channel?: 'sms' | 'email';
  /** "signup" refuses, before any text is sent, a number that already has an account. Left out, a code is sent for signing in. */
  @IsOptional() @IsIn(['signin', 'signup']) purpose?: 'signin' | 'signup';
}

class RegistrationDto {
  @IsIn(['rider', 'driver']) role!: 'rider' | 'driver';
  @IsString() @MinLength(2) @MaxLength(100) fullName!: string;
  /** Optional. When given, the welcome message is emailed too. */
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
}

class PhotoDto { @IsUUID() fileId!: string; }

class VerifyOtpDto {
  @IsString() @MaxLength(20) phone!: string;
  @IsString() @Length(4, 6) code!: string;
  /** A label the app keeps for this phone, so the account's list of phones can name it and a password can be used there later. Never proof of identity. */
  @IsOptional() @IsString() @MaxLength(100) deviceId?: string;
  @IsOptional() @IsString() @MaxLength(80) deviceName?: string;
}

class RegisterDto extends RegistrationDto {
  @IsString() @MaxLength(1000) registrationTicket!: string;
  @IsOptional() @IsString() @MaxLength(100) deviceId?: string;
  @IsOptional() @IsString() @MaxLength(80) deviceName?: string;
}

class RefreshDto {
  /** Left out by the website, whose refresh token travels in an HttpOnly cookie (see web-session.ts). */
  @IsOptional() @IsString() @MaxLength(200) refreshToken?: string;
}

class ChangePasswordDto {
  @IsString() @MinLength(1) @MaxLength(200) currentPassword!: string;
  @IsString() @MinLength(STAFF_PASSWORD_MIN, { message: `use at least ${STAFF_PASSWORD_MIN} characters` }) @MaxLength(200) newPassword!: string;
}

class ForgotPasswordDto { @IsString() @MaxLength(200) email!: string; }
class ResetPasswordDto {
  @IsString() @MinLength(20) @MaxLength(200) token!: string;
  @IsString() @MaxLength(200) @MinLength(STAFF_PASSWORD_MIN, { message: `use at least ${STAFF_PASSWORD_MIN} characters` }) newPassword!: string;
}

class StaffLoginDto {
  @IsString() @MaxLength(200) email!: string;
  @IsString() @MinLength(1) @MaxLength(200) password!: string;
}

/** What the audit trail records about a request besides who made it. */
const metaOf = (req: Request) => ({ userAgent: req.headers['user-agent'] ?? null, requestId: (req as Request & { id?: string }).id ?? null });

@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public() @Post('auth/otp/request') @HttpCode(200) @RateLimit({ limit: 40, windowSeconds: 600 })
  async requestOtp(@Body() dto: RequestOtpDto, @Req() req: Request) {
    const r = await this.auth.requestOtp(dto.phone, dto.channel ?? 'sms', req.ip ?? null, dto.purpose ?? 'signin');
    return { sent: true, sentTo: r.sentTo, maskedEmail: r.maskedEmail, expiresInSeconds: r.expiresInSeconds, resendAfterSeconds: r.resendAfterSeconds, codeLength: r.codeLength, testMode: r.testMode };
  }

  @Public() @Post('auth/otp/verify') @HttpCode(200) @RateLimit({ limit: 60, windowSeconds: 600 })
  async verifyOtp(@Body() dto: VerifyOtpDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.verifyOtp(dto.phone, dto.code, { deviceId: dto.deviceId, deviceName: dto.deviceName, userAgent: req.headers['user-agent'] ?? null, ip: req.ip ?? null });
    const body = { ...r.tokens, role: r.role, isNewUser: r.isNewUser };
    return isWebsite(req) ? forWebsite(res, body) : body;
  }

  @Public() @Post('auth/register') @HttpCode(200) @RateLimit({ limit: 30, windowSeconds: 600 })
  async register(@Body() dto: RegisterDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.register(dto.registrationTicket, { role: dto.role, fullName: dto.fullName, email: dto.email }, { deviceId: dto.deviceId, deviceName: dto.deviceName, userAgent: req.headers['user-agent'] ?? null, ip: req.ip ?? null });
    const body = { ...r.tokens, role: r.role, isNewUser: r.isNewUser };
    return isWebsite(req) ? forWebsite(res, body) : body;
  }

  @Public() @Post('auth/refresh') @HttpCode(200) @RateLimit({ limit: 120, windowSeconds: 60 })
  async refresh(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const website = isWebsite(req);
    const token = dto.refreshToken ?? (website ? readSessionCookie(req) : undefined);
    if (!token) throw new UnauthorizedException('invalid or expired token');
    try {
      const pair = await this.auth.refresh(token);
      return website && dto.refreshToken === undefined ? forWebsite(res, pair) : pair;
    } catch (e) {
      if (website && dto.refreshToken === undefined) clearSessionCookie(res); // a cookie the server no longer accepts is removed, so the page asks for a fresh sign-in once
      throw e;
    }
  }

  @Public() @Post('auth/logout') @HttpCode(204)
  async logout(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const website = isWebsite(req);
    const token = dto.refreshToken ?? (website ? readSessionCookie(req) : undefined);
    if (token) await this.auth.logout(token);
    if (website) clearSessionCookie(res);
  }

  @SelfService() @Post('auth/logout-all') @HttpCode(204)
  async logoutAll(@CurrentUser() me: Principal) {
    await this.auth.logoutEverywhere(me);
  }

  // A ceiling per address, on top of the lock on one account after five wrong passwords: one address cannot work through many accounts.
  @Public() @Post('auth/staff/login') @HttpCode(200) @RateLimit({ limit: 15, windowSeconds: 600 })
  async staffLogin(@Body() dto: StaffLoginDto, @Req() req: Request) {
    const r = await this.auth.staffLogin(dto.email, dto.password, req.ip ?? null, metaOf(req));
    return { ...r.tokens, role: r.role, mustChangePassword: r.mustChangePassword };
  }

  // The same answer whoever asks, and a ceiling per address so it cannot be used to fill someone's inbox.
  @Public() @Post('auth/staff/forgot-password') @HttpCode(204) @RateLimit({ limit: 5, windowSeconds: 600 })
  async forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: Request) {
    await this.auth.requestStaffReset(dto.email, req.ip ?? null, metaOf(req)).catch(() => undefined);
  }

  @Public() @Post('auth/staff/reset-password') @HttpCode(204) @RateLimit({ limit: 10, windowSeconds: 600 })
  async resetPassword(@Body() dto: ResetPasswordDto, @Req() req: Request) {
    await this.auth.resetStaffPassword(dto.token, dto.newPassword, req.ip ?? null, metaOf(req));
  }

  // A new team member (a business included) signs in with a one-time password and must choose their own before anything else: this route stays open to them.
  @Roles('support', 'finance', 'admin', 'business', 'partner') @AllowWhilePasswordChange() @SelfService() @Post('auth/staff/change-password') @HttpCode(204)
  async changePassword(@CurrentUser() me: Principal, @Body() dto: ChangePasswordDto, @Req() req: Request) {
    await this.auth.changeStaffPassword(me.id, dto.currentPassword, dto.newPassword, req.ip ?? null, metaOf(req));
  }

  @AllowWhilePasswordChange() @SelfService() @Get('me')
  me(@CurrentUser() me: Principal) {
    return this.auth.profile(me);
  }

  /** Set (or replace) the rider's profile photo with a picture already sent to POST /files. */
  @Roles('rider') @Post('me/photo') @HttpCode(204)
  async photo(@CurrentUser() me: Principal, @Body() dto: PhotoDto) { await this.auth.setPhoto(me.id, dto.fileId); }
}
