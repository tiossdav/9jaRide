import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { CurrentUser, Principal, Roles } from '../auth/auth.types';
import { DriverProfileService } from './driver-profile.service';

class PhotoDto { @IsUUID() fileId!: string; }
class EarningsQuery { @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) date?: string; }
class TripsQuery { @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number; }

@Controller('driver')
@Roles('driver')
export class DriverProfileController {
  constructor(private readonly profiles: DriverProfileService) {}

  @Get('profile')
  profile(@CurrentUser() me: Principal) { return this.profiles.profile(me.id); }

  /** Set (or replace) the profile photo with a file the driver already uploaded to POST /files. */
  @Post('profile/photo') @HttpCode(204)
  async photo(@CurrentUser() me: Principal, @Body() dto: PhotoDto) { await this.profiles.setPhoto(me.id, dto.fileId); }

  @Get('trips')
  trips(@CurrentUser() me: Principal, @Query() q: TripsQuery) { return this.profiles.trips(me.id, q.limit); }

  /** One day (Nigeria time) of earnings, worked out on the server. ?date=YYYY-MM-DD, today when left out. */
  @Get('earnings')
  earnings(@CurrentUser() me: Principal, @Query() q: EarningsQuery) { return this.profiles.dayEarnings(me.id, q.date); }

  @Get('settlement')
  settlement(@CurrentUser() me: Principal) { return this.profiles.settlement(me.id); }

  @Post('settlement/complete') @HttpCode(204)
  async complete(@CurrentUser() me: Principal) { await this.profiles.completeSettlement(me.id); }
}
