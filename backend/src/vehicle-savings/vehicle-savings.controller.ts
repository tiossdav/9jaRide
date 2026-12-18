import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseInterceptors } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { CurrentUser, Principal, Roles } from '../auth/auth.types';
import { StaffAuditInterceptor } from '../common/audit.interceptor';
import { VehicleSavingsService } from './vehicle-savings.service';

class ListQuery {
  @IsOptional() @IsIn(['all', 'awaiting_agreement', 'active', 'suspended', 'completed', 'cancelled']) status?: string;
  @IsOptional() @IsString() @MaxLength(60) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
}

class ShareDto {
  @IsInt() @Min(0) @Max(5000) bps!: number;
  @IsBoolean() agree!: boolean;
}

class ReasonDto { @IsString() @MinLength(3) @MaxLength(500) reason!: string; }

class TermsDto {
  @IsOptional() @IsInt() @Min(100) @Max(100_000_000_000) outstandingKobo?: number;
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}

/**
 * Staff side of vehicle payment savings. Finance and admins can look; only an admin changes a plan. Approval itself happens when the
 * driver's application is approved (see DriverApplicationsService.approve), so a plan can never exist without a reviewed application.
 */
@Controller('admin')
@UseInterceptors(StaffAuditInterceptor)
export class VehicleSavingsAdminController {
  constructor(private readonly savings: VehicleSavingsService) {}

  @Roles('finance', 'admin') @Get('console/vehicle-savings')
  list(@Query() q: ListQuery) { return this.savings.list(q); }

  /** The approved bounds, so the approval form can start from the usual share and refuse one above the limit. */
  @Roles('finance', 'admin') @Get('console/vehicle-savings/rules')
  rules() { return this.savings.bounds(); }

  @Roles('finance', 'admin') @Get('console/vehicle-savings/:id')
  get(@Param('id', ParseUUIDPipe) id: string) { return this.savings.detail(id); }

  @Roles('admin') @Post('vehicle-savings/:id/terms') @HttpCode(200)
  terms(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TermsDto) { return this.savings.changeTerms(id, me.id, dto); }

  @Roles('admin') @Post('vehicle-savings/:id/suspend') @HttpCode(200)
  suspend(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) { return this.savings.suspend(id, me.id, dto.reason); }

  @Roles('admin') @Post('vehicle-savings/:id/resume') @HttpCode(200)
  resume(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) { return this.savings.resume(id, me.id, dto.reason); }

  @Roles('admin') @Post('vehicle-savings/:id/complete') @HttpCode(200)
  complete(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) { return this.savings.complete(id, me.id, dto.reason); }

  @Roles('admin') @Post('vehicle-savings/:id/cancel') @HttpCode(200)
  cancel(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) { return this.savings.cancel(id, me.id, dto.reason); }
}

/** What a driver sees of their own vehicle payment savings. They can read it and accept the terms; nothing else. The figures come from the server. */
@Controller('driver/vehicle-savings')
@Roles('driver')
export class DriverVehicleSavingsController {
  constructor(private readonly savings: VehicleSavingsService) {}

  @Get()
  mine(@CurrentUser() me: Principal) { return this.savings.forDriver(me.id); }

  @Post('accept') @HttpCode(200)
  accept(@CurrentUser() me: Principal) { return this.savings.accept(me.id); }

  /** The driver changes their own share (0% to 50% of net earnings). Ticking the agreement is required every time. */
  @Post('share') @HttpCode(200)
  share(@CurrentUser() me: Principal, @Body() dto: ShareDto) { return this.savings.changeShare(me.id, dto.bps, dto.agree); }
}
