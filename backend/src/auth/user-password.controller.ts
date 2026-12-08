import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { Request } from 'express';
import { RateLimit } from '../common/rate-limit';
import { CurrentUser, Principal, Public, Roles, SessionDevice } from './auth.types';
import { TokensService } from './tokens.service';
import { UserPasswordService } from './user-password.service';

class DeviceDto {
  /** A label the app keeps for this phone. Used only to recognise a phone that already passed a code check; never proof of identity. */
  @IsOptional() @IsString() @MaxLength(100) deviceId?: string;
  @IsOptional() @IsString() @MaxLength(80) deviceName?: string;
}
class PasswordLoginDto extends DeviceDto {
  @IsString() @MaxLength(20) phone!: string;
  @IsString() @MaxLength(200) password!: string;
}
class SetPasswordDto { @IsString() @MaxLength(200) password!: string; }
class ChangePasswordDto {
  @IsString() @MaxLength(200) currentPassword!: string;
  @IsString() @MaxLength(200) newPassword!: string;
}
class ResetPasswordDto extends DeviceDto {
  @IsString() @MaxLength(20) phone!: string;
  @IsString() @Length(4, 6) code!: string;
  @IsString() @MaxLength(200) newPassword!: string;
}

const deviceOf = (req: Request, dto: DeviceDto): SessionDevice => ({ deviceId: dto.deviceId, deviceName: dto.deviceName, userAgent: req.headers['user-agent'] ?? null, ip: req.ip ?? null });

/** A rider's or driver's password, and the list of phones they are signed in on. A code still recovers an account and confirms a new phone. */
@Controller('auth')
export class UserPasswordController {
  constructor(private readonly passwords: UserPasswordService, private readonly tokens: TokensService) {}

  // Limited per address on top of the lock on one account after five wrong passwords, so one address cannot work through many accounts.
  @Public() @Post('password/login') @HttpCode(200) @RateLimit({ limit: 20, windowSeconds: 600 })
  async login(@Body() dto: PasswordLoginDto, @Req() req: Request) {
    const r = await this.passwords.login(dto.phone, dto.password, deviceOf(req, dto));
    return { ...r.tokens, role: r.role, isNewUser: false };
  }

  @Public() @Post('password/reset') @HttpCode(200) @RateLimit({ limit: 20, windowSeconds: 600 })
  async reset(@Body() dto: ResetPasswordDto, @Req() req: Request) {
    const r = await this.passwords.reset(dto.phone, dto.code, dto.newPassword, deviceOf(req, dto));
    return { ...r.tokens, role: r.role, isNewUser: false };
  }

  @Roles('rider', 'driver') @Post('password/set') @HttpCode(204) @RateLimit({ limit: 10, windowSeconds: 600 })
  async set(@CurrentUser() me: Principal, @Body() dto: SetPasswordDto) { await this.passwords.set(me, dto.password); }

  @Roles('rider', 'driver') @Post('password/change') @HttpCode(204) @RateLimit({ limit: 10, windowSeconds: 600 })
  async change(@CurrentUser() me: Principal, @Body() dto: ChangePasswordDto) { await this.passwords.change(me, dto.currentPassword, dto.newPassword); }

  /** The phones this account is signed in on, with the one in use marked. */
  @Roles('rider', 'driver') @Get('sessions')
  async sessions(@CurrentUser() me: Principal) {
    return (await this.tokens.activeSessions('user', me.id)).map((s) => ({ ...s, current: s.id === me.familyId }));
  }

  /** Sign out one of this account's phones. It must confirm itself with a code again. */
  @Roles('rider', 'driver') @Post('sessions/:id/revoke') @HttpCode(204)
  async revoke(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string) { await this.tokens.revokeFamily('user', me.id, id); }
}
