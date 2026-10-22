import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { CurrentUser, Principal, Roles } from '../auth/auth.types';
import { CheckView, LicenceCheckService } from './licence-check.service';

class LicenceDto { @IsString() @MinLength(1) @MaxLength(40) number!: string; }

/** What a driver may learn: whether the number was found, never what the official record says or how the names compared. */
const forDriver = (v: CheckView) => ({ status: v.status, last4: v.last4 });

/** The driver's own checks. The owner is always the signed-in driver. */
@Controller('driver/application/checks')
@Roles('driver')
export class VerificationController {
  constructor(private readonly licence: LicenceCheckService) {}

  /** What is already known, without asking anyone: the form uses it to show ticks again after a reload or on another device. */
  @Get()
  async mine(@CurrentUser() me: Principal) {
    const all = await this.licence.forDriver(me.id);
    return { enabled: this.licence.enabled, licence: all.map(forDriver) };
  }

  // DISABLED (21 Oct 2026): drivers can no longer ask for a licence check, so nothing reaches QoreID from the onboarding form.
  // The admin inspection page (admin only) is the only caller of the provider now.
  // @Post('licence') @HttpCode(200)
  // async check(@CurrentUser() me: Principal, @Body() dto: LicenceDto) {
  //   return forDriver(await this.licence.check(me.id, dto.number, { waitMs: 3000 }));
  // }
}
