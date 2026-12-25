import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseInterceptors } from '@nestjs/common';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { CurrentUser, Principal, Roles } from '../auth/auth.types';
import { StaffAuditInterceptor } from '../common/audit.interceptor';
import { IdempotencyKey } from '../common/idempotency-key';
import { CashIssuesService } from './cash-issues.service';

class ReportDto { @IsString() @MinLength(5) @MaxLength(2000) message!: string; }
class ReasonDto { @IsString() @MinLength(3) @MaxLength(1000) reason!: string; }
class NoteDto { @IsOptional() @IsString() @MaxLength(1000) note?: string; }
class ListQuery { @IsOptional() @IsString() @MaxLength(20) status?: string; }

/** The driver says the cash for a finished trip was not handed over, or (later) that it was after all. */
@Controller('driver/rides')
@Roles('driver')
export class DriverCashIssuesController {
  constructor(private readonly issues: CashIssuesService) {}

  @Post(':id/cash-not-received') @HttpCode(200)
  report(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @IdempotencyKey() key: string, @Body() dto: ReportDto) {
    return this.issues.report(me.id, id, key, dto.message);
  }

  @Post(':id/cash-received') @HttpCode(200)
  received(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string) { return this.issues.driverReceived(me.id, id); }
}

/** Support looks at the trips waiting on a cash payment and settles them. */
@Controller('admin/cash-issues')
@Roles('support', 'admin')
@UseInterceptors(StaffAuditInterceptor)
export class CashIssuesAdminController {
  constructor(private readonly issues: CashIssuesService) {}

  @Get() list(@Query() q: ListQuery) { return this.issues.list(q.status); }
  @Post(':rideId/received') @HttpCode(204) async received(@CurrentUser() me: Principal, @Param('rideId', ParseUUIDPipe) id: string, @Body() dto: NoteDto) { await this.issues.supportReceived(me.id, id, dto.note ?? ''); }
  @Post(':rideId/bill') @HttpCode(204) async bill(@CurrentUser() me: Principal, @Param('rideId', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) { await this.issues.requestBill(me.id, id, dto.reason); }
}

/** A different person approves or rejects the rider's bill, like any manual money movement. */
@Controller('admin/cash-issues')
@Roles('finance', 'admin')
@UseInterceptors(StaffAuditInterceptor)
export class CashIssuesApprovalController {
  constructor(private readonly issues: CashIssuesService) {}

  @Get('waiting') waiting() { return this.issues.list(); }
  @Post(':rideId/approve') @HttpCode(200) approve(@CurrentUser() me: Principal, @Param('rideId', ParseUUIDPipe) id: string) { return this.issues.approveBill(me.id, me.role as any, id); }
  @Post(':rideId/reject') @HttpCode(204) async reject(@CurrentUser() me: Principal, @Param('rideId', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) { await this.issues.rejectBill(me.id, id, dto.reason); }
}
