import { Body, Controller, Delete, Get, HttpCode, Module, Param, ParseUUIDPipe, Put, UseInterceptors } from '@nestjs/common';
import { IsBoolean, IsString, MaxLength } from 'class-validator';
import { CurrentUser, Principal, Roles } from '../auth/auth.types';
import { AuditReads, StaffAuditInterceptor } from '../common/audit.interceptor';
import { RiderKycService } from './rider-kyc.service';

class SaveDto {
  @IsString() @MaxLength(300) homeAddress!: string;
  @IsBoolean() consent!: boolean;
}

/** The rider's own light details. Off unless RIDER_KYC=ask; never required for booking. */
@Controller('rider/kyc')
@Roles('rider')
export class RiderKycController {
  constructor(private readonly kyc: RiderKycService) {}

  @Get() mine(@CurrentUser() me: Principal) { return this.kyc.mine(me.id); }
  @Put() @HttpCode(200) save(@CurrentUser() me: Principal, @Body() dto: SaveDto) { return this.kyc.save(me.id, dto.homeAddress, dto.consent); }
  @Delete() @HttpCode(204) async withdraw(@CurrentUser() me: Principal) { await this.kyc.withdraw(me.id); }
}

/** Staff looking at what a rider gave. Every look is written to the audit trail. */
@Controller('admin/riders')
@Roles('support', 'admin')
@UseInterceptors(StaffAuditInterceptor)
export class RiderKycAdminController {
  constructor(private readonly kyc: RiderKycService) {}

  @AuditReads() @Get(':id/kyc') get(@Param('id', ParseUUIDPipe) id: string) { return this.kyc.forStaff(id); }
}

@Module({ controllers: [RiderKycController, RiderKycAdminController], providers: [RiderKycService], exports: [RiderKycService] })
export class RiderKycModule {}
