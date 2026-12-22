import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UseInterceptors } from '@nestjs/common';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { CurrentUser, Principal, Roles } from '../auth/auth.types';
import { StaffAuditInterceptor } from '../common/audit.interceptor';
import { Corner, SurgeService, maxSurgeBps } from './surge.service';
import { MIN_REQUESTS, WINDOW_MINUTES, ZoneDemandService } from './zone-demand.service';

class ZoneDto {
  @IsString() @MinLength(2) @MaxLength(60) name!: string;
  @IsNumber() @Min(-90) @Max(90) lat!: number;
  @IsNumber() @Min(-180) @Max(180) lng!: number;
  @IsArray() @ArrayMinSize(3) @ArrayMaxSize(200) boundary!: Corner[];
  @IsIn(['pickup', 'dropoff', 'either']) appliesTo!: 'pickup' | 'dropoff' | 'either';
  @IsNumber() @Min(1.01) @Max(3) multiplier!: number;
  @ArrayMinSize(1) @ArrayMaxSize(7) @ArrayUnique() @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true }) days!: number[];
  @IsInt() @Min(0) @Max(1439) startMinute!: number;
  @IsInt() @Min(1) @Max(1440) endMinute!: number;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

/** Zones change what riders pay, so only an admin may change one, and a zone only starts to count once a second admin approves it. Finance and support can look. */
@Controller('admin/pricing-zones')
@UseInterceptors(StaffAuditInterceptor)
export class SurgeController {
  constructor(private readonly zones: SurgeService, private readonly demand: ZoneDemandService) {}

  private check(z: ZoneDto): ZoneDto {
    const max = maxSurgeBps() / 10_000;
    if (z.multiplier > max) throw new BadRequestException({ code: 'surge_too_high', message: `The most a zone may charge is ${max} times the fare.` });
    if (z.startMinute === z.endMinute) throw new BadRequestException({ code: 'bad_hours', message: 'The start and end time cannot be the same.' });
    if (!z.boundary.every((c) => Array.isArray(c) && c.length === 2 && c.every((n) => typeof n === 'number'))) throw new BadRequestException({ code: 'bad_shape', message: 'Each corner must be a latitude and a longitude.' });
    return z;
  }

  @Roles('support', 'finance', 'admin') @Get() list() { return this.zones.list(); }
  /** How busy each zone is right now, and what we would suggest. A suggestion only: it changes no price. */
  @Roles('support', 'finance', 'admin') @Get('demand') async demandNow() { return { windowMinutes: WINDOW_MINUTES, minRequests: MIN_REQUESTS, zones: await this.demand.now() }; }
  @Roles('support', 'finance', 'admin') @Get(':id/demand') demandHistory(@Param('id', ParseUUIDPipe) id: string, @Query('hours') hours?: string) { return this.demand.history(id, Number(hours) || 24); }
  @Roles('admin') @Post() create(@CurrentUser() me: Principal, @Body() dto: ZoneDto) { return this.zones.create(this.check(dto), me.id); }
  @Roles('admin') @Put(':id') update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ZoneDto) { return this.zones.update(id, this.check(dto)); }
  @Roles('admin') @Post(':id/propose') @HttpCode(200) propose(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string) { return this.zones.propose(id, me.id); }
  @Roles('admin') @Post(':id/approve') @HttpCode(200) approve(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string) { return this.zones.approve(id, me.id); }
  @Roles('admin') @Post(':id/off') @HttpCode(200) off(@Param('id', ParseUUIDPipe) id: string) { return this.zones.switchOff(id); }
  @Roles('admin') @Delete(':id') @HttpCode(204) async remove(@Param('id', ParseUUIDPipe) id: string) { await this.zones.remove(id); }
}
