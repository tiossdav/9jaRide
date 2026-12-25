import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseInterceptors } from '@nestjs/common';
import { Request } from 'express';
import { Type } from 'class-transformer';
import { CurrentUser, NoPartner, Principal } from '../auth/auth.types';
import { AuditReads, StaffAuditInterceptor } from '../common/audit.interceptor';
import { FinanceViewsService } from './finance-views.service';
import { NotificationsService } from './notifications.service';
import { PricingAdminService } from './pricing-admin.service';
import { VehiclesAdminService } from './vehicles-admin.service';
import { IsDate, IsIn, IsInt, IsOptional, IsString, Matches, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Roles } from '../auth/auth.types';
import { ConsoleService } from './console.service';

class TripsQuery {
  @IsOptional() @IsString() @MaxLength(60) search?: string;
  @IsOptional() @IsIn(['completed', 'cancelled', 'active', 'scheduled']) status?: 'completed' | 'cancelled' | 'active' | 'scheduled';
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
  @IsOptional() @IsIn(['paid', 'failed']) charge?: 'paid' | 'failed';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

class PeopleQuery {
  @IsOptional() @IsString() @MaxLength(60) search?: string;
  @IsOptional() @IsIn(['active', 'suspended', 'onboarding', 'submitted', 'approved']) status?: string; // the last three are driver stages
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

class LedgerQuery {
  @IsOptional() @IsString() @MaxLength(60) search?: string;
  @IsOptional() @IsString() @MaxLength(40) kind?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

class SinceQuery { @IsOptional() @Type(() => Date) @IsDate() since?: Date; }

const DATE = /^\d{4}-\d{2}-\d{2}$/;
class RangeQuery {
  @IsOptional() @Matches(DATE) from?: string;
  @IsOptional() @Matches(DATE) to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class WalletQuery extends RangeQuery {
  @IsOptional() @IsIn(['customer', 'driver']) userType?: string;
  @IsOptional() @IsIn(['credit', 'debit']) type?: string;
  @IsOptional() @IsUUID() userId?: string;
}
class KindQuery { @IsIn(['driver', 'stakeholder']) kind!: 'driver' | 'stakeholder'; }
class YearQuery { @IsOptional() @Type(() => Number) @IsInt() @Min(2020) @Max(2100) year?: number; }

class DaysQuery { @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(90) days?: number; }

class ProposalDto {
  @Matches(/^[a-z][a-z0-9_]{1,29}$/) category!: string;
  @Type(() => Date) @IsDate() effectiveFrom!: Date;
  @IsInt() @Min(0) @Max(100_000_000) baseKobo!: number;
  @IsInt() @Min(0) @Max(10_000_000) perKmKobo!: number;
  @IsInt() @Min(0) @Max(10_000_000) perMinuteKobo!: number;
  @IsInt() @Min(0) @Max(10_000_000) waitingPerMinuteKobo!: number;
  /** Price per minute of waiting at a stopover. Left out: 0, nothing is charged for stopovers. */
  @IsOptional() @IsInt() @Min(0) @Max(10_000_000) stopoverPerMinuteKobo?: number;
  @IsInt() @Min(0) @Max(7200) freeWaitingSeconds!: number;
  @IsInt() @Min(0) @Max(10_000_000) taxKobo!: number;
  @IsInt() @Min(1) @Max(100_000) roundingStepKobo!: number;
  @IsInt() @Min(1) @Max(10_000) estimateLowBps!: number;
  @IsInt() @Min(10_000) @Max(30_000) estimateHighBps!: number;
}

class ReasonDto { @IsString() @MinLength(3) @MaxLength(500) reason!: string; }

class NewVehicleDto {
  @IsUUID() driverId!: string;
  @Matches(/^[a-z][a-z0-9_]{1,29}$/) category!: string;
  @IsString() @MinLength(2) @MaxLength(50) make!: string;
  @IsString() @MinLength(2) @MaxLength(30) colour!: string;
  @IsString() @MinLength(5) @MaxLength(14) plate!: string;
}

class SafetyQuery {
  @IsOptional() @IsIn(['open', 'acknowledged', 'resolved']) status?: 'open' | 'acknowledged' | 'resolved';
}

/** Read-only screens for the admin portal. Support and admin staff only. */
@Controller('admin/console')
@Roles('support', 'admin')
export class ConsoleController {
  constructor(private readonly console: ConsoleService, private readonly pricingAdmin: PricingAdminService, private readonly vehiclesAdmin: VehiclesAdminService, private readonly notices: NotificationsService, private readonly views: FinanceViewsService) {}

  /** What happened since the given moment, for the pop-ups. Every team sees its own kinds of event. */
  @Roles('support', 'finance', 'admin') @Get('notifications')
  notifications(@CurrentUser() me: Principal, @Query() q: SinceQuery) { return this.notices.feed(me.role, q.since ?? new Date(Date.now() - 3_600_000)); }

  /** The bell: everything open (however old) and what was resolved lately, for the caller's role. The same for everyone with the same role, signed in or not. */
  @Roles('support', 'finance', 'admin') @Get('notification-center')
  notificationCenter(@CurrentUser() me: Principal) { return this.notices.center(me.role, me.id); }

  /** The caller has opened the bell. */
  @Roles('support', 'finance', 'admin') @Post('notification-center/seen') @HttpCode(200)
  async notificationsSeen(@CurrentUser() me: Principal) { await this.notices.markSeen(me.id); return { ok: true }; }

  @Get('dashboard') dashboard() { return this.console.dashboard(); }
  @Get('live') live() { return this.console.live(); }
  /** Live trip GPS monitoring: every trip in progress with its driver's position, and one trip in full. */
  @Get('live-trips') async liveTrips(@CurrentUser() me: Principal, @Req() req: Request) {
    await this.console.noteLocationView(me.id, '/admin/console/live-trips', {}, req.ip ?? null); // who looked at where drivers are; once per 15 minutes per person
    return this.console.liveTrips();
  }
  @Get('live-trips/:id') async liveTrip(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    await this.console.noteLocationView(me.id, '/admin/console/live-trips/:id', { id }, req.ip ?? null);
    return this.console.liveTrip(id);
  }
  /** One trip's GPS route after the fact: the stored points while they are kept, then the archive for flagged, SOS and kept trips. Every look is written to the audit trail. */
  @AuditReads() @UseInterceptors(StaffAuditInterceptor) @Get('trips/:id/trail')
  tripTrail(@Param('id', ParseUUIDPipe) id: string) { return this.console.tripTrail(id); }
  /** Keeps a trip's trail past the retention period (for a dispute or an investigation). */
  @Post('trips/:id/keep-trail') @HttpCode(200) @UseInterceptors(StaffAuditInterceptor)
  keepTrail(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: { reason?: string }) { return this.console.keepTrail(id, me.id, body?.reason); }
  @Get('trips/overview') tripsOverview() { return this.console.tripsOverview(); }

  @Get('trips')
  trips(@Query() q: TripsQuery) {
    return this.console.trips({ search: q.search, status: q.status, from: q.from, to: q.to, charge: q.charge, page: q.page ?? 1, pageSize: q.pageSize ?? 20 });
  }

  @Get('trips/:id') trip(@Param('id', ParseUUIDPipe) id: string) { return this.console.trip(id); }
  // the whole list the screen's search and status filter match, as a spreadsheet; it holds phone numbers and emails, so every export is written to the audit trail
  @Roles('admin') @AuditReads() @UseInterceptors(StaffAuditInterceptor) @Get('drivers.csv') @Header('Content-Type', 'text/csv; charset=utf-8') @Header('Content-Disposition', 'attachment; filename="drivers.csv"')
  driversCsv(@Query() q: PeopleQuery) { return this.console.driversCsv({ search: q.search, status: q.status }); }
  @Roles('admin') @AuditReads() @UseInterceptors(StaffAuditInterceptor) @Get('customers.csv') @Header('Content-Type', 'text/csv; charset=utf-8') @Header('Content-Disposition', 'attachment; filename="customers.csv"')
  customersCsv(@Query() q: PeopleQuery) { return this.console.customersCsv({ search: q.search, status: q.status }); }
  @Get('drivers') drivers(@Query() q: PeopleQuery) { return this.console.drivers({ search: q.search, status: q.status, page: q.page ?? 1, pageSize: q.pageSize ?? 20 }); }
  // shows a person's identity numbers, address and next of kin: every look by a team member is written to the audit trail
  @AuditReads() @UseInterceptors(StaffAuditInterceptor) @Get('people/:id') person(@Param('id', ParseUUIDPipe) id: string) { return this.console.person(id); }
  @AuditReads() @UseInterceptors(StaffAuditInterceptor) @Get('people/:id/ratings') personRatings(@Param('id', ParseUUIDPipe) id: string) { return this.console.personRatings(id); }
  @AuditReads() @UseInterceptors(StaffAuditInterceptor) @Get('people/:id/referrals') personReferrals(@Param('id', ParseUUIDPipe) id: string) { return this.console.personReferrals(id); }
  @Get('vehicles') vehicles(@Query() q: PeopleQuery) { return this.console.vehicles({ search: q.search, page: q.page ?? 1, pageSize: q.pageSize ?? 20 }); }
  @Roles('finance', 'admin') @Get('finance') finance() { return this.console.finance(); }
  @Roles('admin') @Get('activity') activity(@Query() q: PeopleQuery) { return this.console.activity({ search: q.search, page: q.page ?? 1, pageSize: q.pageSize ?? 25 }); }
  @Roles('finance', 'admin') @Get('revenue') revenue(@Query() q: DaysQuery) { return this.console.revenue(q.days ?? 30); }
  @Roles('finance', 'admin') @Get('revenue/summary') revenueSummary(@Query() q: YearQuery) { return this.views.revenueSummary(q.year); }
  @Roles('finance', 'admin') @Get('revenue/days') revenueDays(@Query() q: RangeQuery) { return this.views.revenueDays({ from: q.from, to: q.to, page: q.page ?? 1, pageSize: q.pageSize ?? 10 }); }
  @Roles('finance', 'admin') @Get('wallet/transactions') walletTransactions(@Query() q: WalletQuery) { return this.views.walletTransactions({ ...q, page: q.page ?? 1, pageSize: q.pageSize ?? 10 }); }
  @Roles('finance', 'admin') @Get('payouts/summary') payoutsSummary(@Query() q: KindQuery) { return this.views.payoutsSummary(q.kind); }
  @Roles('finance', 'admin') @Get('reconciliation/days') reconciliationDays(@Query() q: RangeQuery) { return this.views.reconciliationDays({ from: q.from, to: q.to, page: q.page ?? 1, pageSize: q.pageSize ?? 10 }); }
  @Roles('finance', 'admin') @Get('ledger') ledger(@Query() q: LedgerQuery) { return this.console.ledger({ search: q.search, kind: q.kind, page: q.page ?? 1, pageSize: q.pageSize ?? 25 }); }
  @Roles('finance', 'admin') @Get('ledger/:id') ledgerEntries(@Param('id', ParseUUIDPipe) id: string) { return this.console.ledgerEntries(id); }
  @Get('ratings') ratings() { return this.console.ratings(); }
  @Roles('admin') @AuditReads() @UseInterceptors(StaffAuditInterceptor) @Get('trips.csv') @Header('Content-Type', 'text/csv; charset=utf-8') @Header('Content-Disposition', 'attachment; filename="trips.csv"')
  tripsCsv(@Query() q: TripsQuery) { return this.console.tripsCsv(q.status); }
  @NoPartner() @Roles('admin') @Get('activity.csv') @Header('Content-Type', 'text/csv; charset=utf-8') @Header('Content-Disposition', 'attachment; filename="activity.csv"')
  activityCsv() { return this.console.activityCsv(); }

  // fee changes: propose, approve by a different admin, or discard
  @Roles('admin') @UseInterceptors(StaffAuditInterceptor) @Post('pricing') @HttpCode(200)
  propose(@CurrentUser() me: Principal, @Body() dto: ProposalDto) { return this.pricingAdmin.propose(me.id, dto); }
  @Roles('admin') @UseInterceptors(StaffAuditInterceptor) @Post('pricing/:id/approve') @HttpCode(204)
  async approvePricing(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string) { await this.pricingAdmin.approve(me.id, id); }
  @Roles('admin') @UseInterceptors(StaffAuditInterceptor) @Delete('pricing/:id') @HttpCode(204)
  async discardPricing(@Param('id', ParseUUIDPipe) id: string) { await this.pricingAdmin.discard(id); }

  @Get('vehicles/:id') vehicle(@Param('id', ParseUUIDPipe) id: string) { return this.vehiclesAdmin.get(id); }
  @UseInterceptors(StaffAuditInterceptor) @Post('vehicles/:id/suspend') @HttpCode(204)
  async suspendVehicle(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) { await this.vehiclesAdmin.suspend(me.id, id, dto.reason); }
  @UseInterceptors(StaffAuditInterceptor) @Post('vehicles/:id/reinstate') @HttpCode(204)
  async reinstateVehicle(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) { await this.vehiclesAdmin.reinstate(me.id, id, dto.reason); }
  @Roles('admin') @UseInterceptors(StaffAuditInterceptor) @Post('vehicles') @HttpCode(200)
  addVehicle(@CurrentUser() me: Principal, @Body() dto: NewVehicleDto) { return this.vehiclesAdmin.add(me.id, dto); }

  @Get('customers') customers() { return this.console.customers(); }
  @Get('safety') safety(@Query() q: SafetyQuery) { return this.console.safety(q.status); }
  @Get('sos/:id') sos(@Param('id', ParseUUIDPipe) id: string) { return this.console.sos(id); }
  @Get('pricing') pricing() { return this.console.pricing(); }
}
