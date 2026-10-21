import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { IsString, Length, MaxLength } from 'class-validator';
import { Request } from 'express';
import { RateLimit } from '../common/rate-limit';
import { CurrentUser, Principal, Roles } from './auth.types';
import { EmailVerificationService } from './email-verification.service';

class EmailDto {
  @IsString() @MaxLength(254) email!: string;
}

class EmailCodeDto extends EmailDto {
  @IsString() @Length(4, 6) code!: string;
}

/** The driver proves they own the email address on their application, before the application can be sent. */
@Controller('driver/email')
@Roles('driver')
export class EmailVerificationController {
  constructor(private readonly emails: EmailVerificationService) {}

  /** Which address, if any, this account has already verified. */
  @Get()
  status(@CurrentUser() me: Principal) {
    return this.emails.status(me.id);
  }

  /** Sends a code to the address. The answer never contains the code. */
  @Post('code') @HttpCode(200) @RateLimit({ limit: 12, windowSeconds: 3600 })
  async code(@CurrentUser() me: Principal, @Body() dto: EmailDto, @Req() req: Request) {
    const r = await this.emails.request(me.id, dto.email, req.ip ?? null);
    return { sent: r.expiresInSeconds > 0, alreadyVerified: r.expiresInSeconds === 0, email: r.email, expiresInSeconds: r.expiresInSeconds, resendAfterSeconds: r.resendAfterSeconds, codeLength: r.codeLength, testMode: r.testMode };
  }

  @Post('verify') @HttpCode(200) @RateLimit({ limit: 40, windowSeconds: 3600 })
  async verify(@CurrentUser() me: Principal, @Body() dto: EmailCodeDto) {
    const r = await this.emails.verify(me.id, dto.email, dto.code);
    return { verified: true, email: r.email, verifiedAt: r.verifiedAt };
  }
}
