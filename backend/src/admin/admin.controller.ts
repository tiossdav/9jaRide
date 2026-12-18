import { Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Query, UseInterceptors } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, IsDefined, IsArray, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested, IsBoolean, IsNumber,
} from 'class-validator';
import { CurrentUser, Principal, Roles } from '../auth/auth.types';
import { AuditCritical, AuditReads, StaffAuditInterceptor } from '../common/audit.interceptor';
import { IdempotencyKey } from '../common/idempotency-key';
import { RateLimit } from '../common/rate-limit';
import { AdjustmentsService } from './adjustments.service';
import { ApplicationDraftsService } from '../application-drafts/application-drafts.service';
import { DOCUMENT_KINDS, DocumentKind, DriverApplicationsService } from './driver-applications.service';
import { PaymentExceptionsService } from './payment-exceptions.service';

const reason = () => [IsString(), MinLength(3), MaxLength(500)];
function Reason() {
  return (target: object, key: string) => reason().forEach((d) => d(target, key));
}

// ---------------------------------------------------------------- driver side

class VehicleDto {
  /** Left out while categories are paused: the server uses the one ride type. */
  @IsOptional() @Matches(/^[a-z][a-z0-9_]{1,29}$/) category?: string;
  @IsOptional() @IsString() @MaxLength(50) make?: string;
  @IsOptional() @IsString() @MaxLength(30) colour?: string;
  @IsOptional() @IsString() @MaxLength(14) plate?: string;
}

class OwnerDto {
  @IsString() @MinLength(2) @MaxLength(100) name!: string;
  @IsString() @MaxLength(20) phone!: string;
}

/** The car staff give a driver on a payment plan. All of it is required, unlike the driver's own declaration. */
class AssignedVehicleDto {
  @IsOptional() @Matches(/^[a-z][a-z0-9_]{1,29}$/) category?: string;
  @IsString() @MinLength(2) @MaxLength(50) make!: string;
  @IsString() @MinLength(2) @MaxLength(30) colour!: string;
  @IsString() @MinLength(5) @MaxLength(14) plate!: string;
}

class PlanDto {
  @IsInt() @Min(1) @Max(10_000_000_000) totalKobo!: number;
  @IsInt() @Min(0) @Max(10_000_000_000) depositKobo!: number;
  @IsInt() @Min(1) @Max(10_000_000_000) instalmentKobo!: number;
  @IsIn(['daily', 'weekly', 'monthly']) frequency!: 'daily' | 'weekly' | 'monthly';
  @IsDateString({ strict: true }) startsOn!: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

class AssignmentDto {
  @ValidateNested() @Type(() => AssignedVehicleDto) vehicle!: AssignedVehicleDto;
  @ValidateNested() @Type(() => PlanDto) plan!: PlanDto;
}

/** Giving a business vehicle to the driver at approval. Optional: a business can also give one later from its own list. */
class FleetAssignDto {
  @IsUUID() fleetVehicleId!: string;
  @IsInt() @Min(0) @Max(9000) deductionBps!: number;
  @IsOptional() @IsInt() @Min(1) targetKobo?: number;
}

/** Approving a payment-in-progress application: what is still owed and the share of each trip set aside. An admin confirms both. */
class SavingsApproveDto {
  @IsInt() @Min(100) @Max(100_000_000_000) outstandingKobo!: number;
  /** Ignored: the share is the driver's own choice, taken from their application. Kept so an older admin portal still works. */
  @IsOptional() @IsInt() bps?: number;
}

class PaymentDto {
  @IsInt() @Min(100) @Max(100_000_000_000) outstandingKobo!: number;
}

class ApproveDto {
  @IsOptional() @ValidateNested() @Type(() => SavingsApproveDto) savings?: SavingsApproveDto;
  @IsOptional() @ValidateNested() @Type(() => FleetAssignDto) fleet?: FleetAssignDto;
  @IsOptional() @ValidateNested() @Type(() => AssignmentDto) assignment?: AssignmentDto;
  /** The category the reviewer confirmed after inspecting the vehicle. Defaults to the one the driver asked for. */
  @IsOptional() @Matches(/^[a-z][a-z0-9_]{1,29}$/) category?: string;
}

const RETIRED_DOCUMENTS = ['inspection_certificate', 'owner_consent'];

class DocumentDto {
  @IsIn(DOCUMENT_KINDS) kind!: DocumentKind;
  @IsOptional() @IsString() @MaxLength(60) number?: string;
  @IsUUID() fileId!: string;
  @IsOptional() @IsDateString({ strict: true }) expiresOn?: string;
}

class NextOfKinDto {
  @IsString() @MinLength(2) @MaxLength(100) name!: string;
  @IsString() @MaxLength(20) phone!: string;
  @IsOptional() @IsString() @MaxLength(40) relationship?: string;
  @IsString() @MinLength(5) @MaxLength(300) address!: string;
}

class PersonalDto {
  @IsString() @MaxLength(120) email!: string;
  @IsIn(['whatsapp', 'email']) contactPreference!: 'whatsapp' | 'email';
  @IsOptional() @IsDateString({ strict: true }) dateOfBirth?: string;
  @IsString() @MaxLength(11) nin!: string;
  @IsString() @MaxLength(30) lassdri!: string;
  @IsString() @MinLength(5) @MaxLength(300) address!: string;
  @IsDefined() @ValidateNested() @Type(() => NextOfKinDto) nextOfKin!: NextOfKinDto;
}

class AgreementDto {
  @IsOptional() @IsBoolean() accepted?: boolean;
  @IsOptional() @IsBoolean() fullyPaid?: boolean;
}

class ApplicationDto {
  @IsOptional() @ValidateNested() @Type(() => AgreementDto) agreement?: AgreementDto;
  @IsOptional() @IsString() @MaxLength(30) arrangement?: string;
  @IsOptional() @IsInt() @Min(0) @Max(9000) deductionBps?: number;
  @IsOptional() @ValidateNested() @Type(() => PaymentDto) payment?: PaymentDto;
  @IsDefined() @ValidateNested() @Type(() => VehicleDto) vehicle!: VehicleDto;
  @IsOptional() @ValidateNested() @Type(() => OwnerDto) owner?: OwnerDto;
  @IsDefined() @ValidateNested() @Type(() => PersonalDto) personal!: PersonalDto;
  // Older copies of the apps still send documents that are no longer asked for (the inspection certificate and owner consent). They are left out instead of failing the whole application.
  @Transform(({ value }) => (Array.isArray(value) ? value.filter((d) => !RETIRED_DOCUMENTS.includes(d?.kind)) : value))
  @IsArray() @ArrayMaxSize(12) @ValidateNested({ each: true }) @Type(() => DocumentDto) documents!: DocumentDto[];
}

class IdentifierQuery {
  @IsIn(['nin', 'lassdri', 'drivers_licence']) kind!: 'nin' | 'lassdri' | 'drivers_licence';
  @IsString() @MinLength(1) @MaxLength(40) value!: string;
}

@Controller('driver/application')
@Roles('driver')
export class DriverApplicationController {
  constructor(private readonly applications: DriverApplicationsService, private readonly drafts: ApplicationDraftsService) {}

  // A driver sends once, or again after staff ask for changes: a handful an hour is plenty. (The NIN look-up behind it may be charged.)
  @Post() @HttpCode(200) @RateLimit({ limit: 10, windowSeconds: 3600 })
  async submit(@CurrentUser() me: Principal, @Body() dto: ApplicationDto) {
    const sent = await this.applications.submit(me.id, dto);
    await this.drafts.remove(me.id).catch(() => undefined); // the draft has done its job; failing to delete it must not undo a submitted application
    return sent;
  }

  @Get()
  mine(@CurrentUser() me: Principal) {
    return this.applications.mine(me.id);
  }

  /** The ways to get a vehicle, and the ride types on offer, shown on the sign-up screen. */
  @Get('arrangements')
  async arrangements() {
    return { items: await this.applications.arrangements(), categories: await this.applications.categories() };
  }

  /** Whether a NIN, LASDRI or licence number is free, so the app can say so beside the field before the form is sent. Yes or no only. */
  @Get('identifier')
  async identifier(@CurrentUser() me: Principal, @Query() q: IdentifierQuery) {
    return { available: await this.applications.identifierAvailable(me.id, q.kind, q.value) };
  }
}

// ---------------------------------------------------------------- staff: driver review and accounts

class ApplicationQuery {
  @IsOptional() @IsIn(['SUBMITTED', 'CHANGES_REQUESTED', 'APPROVED', 'REJECTED']) status?: string;
  /** The queue is worked oldest first, but a long backlog must never hide the newest sign-ups, so a caller can start from the other end or page on. */
  @IsOptional() @IsIn(['oldest', 'newest']) order?: 'oldest' | 'newest';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100_000) offset?: number;
}

class ChangesDto {
  @Reason() note!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) items?: string[];
}

class NoteDto {
  @Reason() note!: string;
}

class ReasonDto {
  @Reason() reason!: string;
}

@Controller('admin')
@Roles('support', 'admin')
@UseInterceptors(StaffAuditInterceptor)
export class AdminDriversController {
  constructor(private readonly applications: DriverApplicationsService) {}

  @Get('driver-applications')
  queue(@Query() q: ApplicationQuery) {
    return this.applications.queue(q.status, { order: q.order, limit: q.limit, offset: q.offset });
  }

  // the whole application: NIN, LASDRI number, date of birth, home address, next of kin. Every look is written to the audit trail.
  @AuditReads() @Get('driver-applications/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.applications.get(id);
  }

  @AuditCritical() @Post('driver-applications/:id/approve') @HttpCode(204)
  async approve(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ApproveDto) {
    // giving a driver a car on a payment plan commits company money, so it is an admin decision
    if ((dto.assignment || dto.fleet) && me.role !== 'admin') throw new ForbiddenException('only an admin can assign a vehicle at approval');
    // a payment plan sets money aside from a driver's earnings, so only an admin can confirm one
    if (dto.savings && me.role !== 'admin') throw new ForbiddenException('only an admin can approve a vehicle payment plan');
    await this.applications.approve(id, me.id, { assignment: dto.assignment, category: dto.category, fleet: dto.fleet, savings: dto.savings });
  }

  /** Admin only: accept the NIN of an application by hand when the check could not settle it. */
  /** Ask the provider about the driver's licence again (billed again). For applications sent before the check existed, or one that gave up. */
  @Roles('admin') @Post('driver-applications/:id/check-licence') @HttpCode(200)
  async checkLicence(@Param('id', ParseUUIDPipe) id: string) {
    const v = await this.applications.checkLicenceNow(id);
    return { status: v.status, nameMatch: v.nameMatch, expiry: v.expiry, birthdate: v.birthdate, checkedAt: v.checkedAt, last4: v.last4 };
  }

  /** Testing only (21 Oct 2026): the driver's details next to what the last QoreID check kept. Admins only; viewing asks nobody and changes nothing. */
  @AuditReads() @Roles('admin') @Get('driver-applications/:id/qoreid')
  qoreIdInspection(@Param('id', ParseUUIDPipe) id: string) {
    return this.applications.qoreIdInspection(id);
  }

  /** Testing only: asks QoreID now (billed) and returns its answer as it came. Stores nothing and changes no status. Admins only. */
  @Roles('admin') @Post('driver-applications/:id/qoreid/run') @HttpCode(200)
  qoreIdRun(@Param('id', ParseUUIDPipe) id: string) {
    return this.applications.qoreIdRun(id);
  }

  /** Testing only: asks QoreID about the driver's NIN now (billed), answered as it came. Stores nothing and changes no status. Admins only. */
  @Roles('admin') @Post('driver-applications/:id/qoreid/run-nin') @HttpCode(200)
  qoreIdRunNin(@Param('id', ParseUUIDPipe) id: string) {
    return this.applications.qoreIdRunNin(id);
  }

  /** An administrator confirms a document's check after looking at the record the provider found. Only a found record can be confirmed. */
  @Roles('admin') @Post('driver-applications/:id/verification/:doc/confirm') @HttpCode(200) @UseInterceptors(StaffAuditInterceptor)
  confirmVerification(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Param('doc') doc: string) {
    if (doc !== 'nin' && doc !== 'licence') throw new NotFoundException('unknown document');
    return this.applications.confirmVerification(id, doc, me.id);
  }

  @Roles('admin') @Post('driver-applications/:id/accept-nin') @HttpCode(204)
  async acceptNin(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NoteDto) {
    await this.applications.acceptNinByHand(id, me.id, dto.note);
  }

  @Post('driver-applications/:id/request-changes') @HttpCode(204)
  async changes(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ChangesDto) {
    await this.applications.requestChanges(id, me.id, dto.note, dto.items ?? []);
  }

  @Post('driver-applications/:id/reject') @HttpCode(204)
  async reject(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) {
    await this.applications.reject(id, me.id, dto.reason);
  }

  @Post('users/:id/suspend') @HttpCode(200)
  async suspend(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) {
    return { changed: await this.applications.setAccountStatus(id, me.id, 'suspended', dto.reason) };
  }

  @Post('users/:id/reinstate') @HttpCode(200)
  async reinstate(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) {
    return { changed: await this.applications.setAccountStatus(id, me.id, 'active', dto.reason) };
  }
}

// ---------------------------------------------------------------- staff: adjustments and payment exceptions

class AdjustmentDto {
  @IsIn(['refund', 'credit', 'debit', 'topup_correction']) kind!: 'refund' | 'credit' | 'debit' | 'topup_correction';
  @IsUUID() userId!: string;
  @IsInt() @Min(1) @Max(1_000_000_000) amountKobo!: number;
  @Reason() reason!: string;
  @ValidateIf((o) => o.kind === 'refund') @IsUUID() rideId?: string;
  @ValidateIf((o) => o.kind === 'topup_correction') @IsString() @Matches(/^[A-Za-z0-9_.-]{6,100}$/) providerReference?: string;
}

class AdjustmentQuery {
  @IsOptional() @IsIn(['PENDING_APPROVAL', 'POSTED', 'REJECTED']) status?: string;
}

class ResolveDto {
  @IsIn(['intent', 'finding', 'payout']) sourceKind!: 'intent' | 'finding' | 'payout';
  @IsString() @MinLength(1) @MaxLength(300) sourceId!: string;
  @IsIn(['corrected', 'dismissed', 'contacted_user']) resolution!: 'corrected' | 'dismissed' | 'contacted_user';
  @Reason() note!: string;
  @IsOptional() @IsUUID() adjustmentId?: string;
}

/** Support can ask for a refund; finance and admin decide. Nobody decides their own request. */
@Controller('admin')
@UseInterceptors(StaffAuditInterceptor)
export class AdminMoneyController {
  constructor(private readonly adjustments: AdjustmentsService, private readonly exceptions: PaymentExceptionsService) {}

  @AuditCritical() @Roles('support', 'finance', 'admin') @Post('adjustments') @HttpCode(200)
  request(@CurrentUser() me: Principal, @IdempotencyKey() key: string, @Body() dto: AdjustmentDto) {
    return this.adjustments.request({ ...dto, idempotencyKey: key, requestedBy: me.id });
  }

  @Roles('support', 'finance', 'admin') @Get('adjustments')
  list(@Query() q: AdjustmentQuery) {
    return this.adjustments.list(q.status);
  }

  @Roles('support', 'finance', 'admin') @Get('adjustments/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.adjustments.get(id);
  }

  @AuditCritical() @Roles('finance', 'admin') @Post('adjustments/:id/approve') @HttpCode(200)
  async approve(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return { approved: await this.adjustments.approve(id, me.id, me.role) };
  }

  @AuditCritical() @Roles('finance', 'admin') @Post('adjustments/:id/reject') @HttpCode(200)
  async reject(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) {
    return { rejected: await this.adjustments.reject(id, me.id, dto.reason) };
  }

  @Roles('finance', 'admin') @Get('payment-exceptions')
  openExceptions() {
    return this.exceptions.listOpen();
  }

  @AuditCritical() @Roles('finance', 'admin') @Post('payment-exceptions/resolve') @HttpCode(204)
  async resolve(@CurrentUser() me: Principal, @Body() dto: ResolveDto) {
    await this.exceptions.resolve(me.id, dto);
  }
}
