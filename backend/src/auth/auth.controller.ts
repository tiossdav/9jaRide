import { Body, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { IsEmail, IsIn, IsOptional, IsString, Length, MaxLength, MinLength } from 'class-validator';
import { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { CurrentUser, Principal, Public, Roles } from './auth.types';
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

class VerifyOtpDto {
  @IsString() @MaxLength(20) phone!: string;
  @IsString() @Length(4, 6) code!: string;
}

class RegisterDto extends RegistrationDto {
  @IsString() @MaxLength(1000) registrationTicket!: string;
}

class RefreshDto {
  /** Left out by the website, whose refresh token travels in an HttpOnly cookie (see web-session.ts). */
  @IsOptional() @IsString() @MaxLength(200) refreshToken?: string;
}

class ChangePasswordDto {
  @IsString() @MinLength(1) @MaxLength(200) currentPassword!: string;
  @IsString() @MinLength(12) @MaxLength(200) newPassword!: string;
}

class StaffLoginDto {
  @IsString() @MaxLength(200) email!: string;
  @IsString() @MinLength(1) @MaxLength(200) password!: string;
}

@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public() @Post('auth/otp/request') @HttpCode(200)
  async requestOtp(@Body() dto: RequestOtpDto, @Req() req: Request) {
    const r = await this.auth.requestOtp(dto.phone, dto.channel ?? 'sms', req.ip ?? null, dto.purpose ?? 'signin');
    return { sent: true, sentTo: r.sentTo, maskedEmail: r.maskedEmail, expiresInSeconds: r.expiresInSeconds, resendAfterSeconds: r.resendAfterSeconds, codeLength: r.codeLength, testMode: r.testMode };
  }

  @Public() @Post('auth/otp/verify') @HttpCode(200)
  async verifyOtp(@Body() dto: VerifyOtpDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.verifyOtp(dto.phone, dto.code);
    const body = { ...r.tokens, role: r.role, isNewUser: r.isNewUser };
    return isWebsite(req) ? forWebsite(res, body) : body;
  }

  @Public() @Post('auth/register') @HttpCode(200)
  async register(@Body() dto: RegisterDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.register(dto.registrationTicket, { role: dto.role, fullName: dto.fullName, email: dto.email });
    const body = { ...r.tokens, role: r.role, isNewUser: r.isNewUser };
    return isWebsite(req) ? forWebsite(res, body) : body;
  }

  @Public() @Post('auth/refresh') @HttpCode(200)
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

  @Post('auth/logout-all') @HttpCode(204)
  async logoutAll(@CurrentUser() me: Principal) {
    await this.auth.logoutEverywhere(me);
  }

  @Public() @Post('auth/staff/login') @HttpCode(200)
  async staffLogin(@Body() dto: StaffLoginDto) {
    const r = await this.auth.staffLogin(dto.email, dto.password);
    return { ...r.tokens, role: r.role, mustChangePassword: r.mustChangePassword };
  }

  @Roles('support', 'finance', 'admin') @Post('auth/staff/change-password') @HttpCode(204)
  async changePassword(@CurrentUser() me: Principal, @Body() dto: ChangePasswordDto) {
    await this.auth.changeStaffPassword(me.id, dto.currentPassword, dto.newPassword);
  }

  @Get('me')
  me(@CurrentUser() me: Principal) {
    return this.auth.profile(me);
  }
}
