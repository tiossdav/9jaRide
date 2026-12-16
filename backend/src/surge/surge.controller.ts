import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, UseInterceptors } from '@nestjs/common';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { CurrentUser, Principal, Roles } from '../auth/auth.types';
import { StaffAuditInterceptor } from '../common/audit.interceptor';
import { SurgeService, maxSurgeBps } from './surge.service';

class ZoneDto {
  @IsString() @MinLength(2) @MaxLength(60) name!: string;
  @IsNumber() @Min(-90) @Max(90) lat!: number;
  @IsNumber() @Min(-180) @Max(180) lng!: number;
  @IsInt() @Min(100) @Max(20_000) radiusM!: number;
  @IsIn(['pickup', 'dropoff', 'either']) appliesTo!: 'pickup' | 'dropoff' | 'either';
  @IsNumber() @Min(1.01) @Max(3) multiplier!: number;
  @ArrayMinSize(1) @ArrayMaxSize(7) @ArrayUnique() @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true }) days!: number[];
  @IsInt() @Min(0) @Max(1439) startMinute!: number;
  @IsInt() @Min(1) @Max(1440) endMinute!: number;
  @IsOptional() @IsBoolean() active?: boolean;
}

/** Surge changes what riders pay, so only an admin may set one; finance and support can see them to answer questions. */
@Controller('admin/surge-zones')
@UseInterceptors(StaffAuditInterceptor)
export class SurgeController {
  constructor(private readonly surge: SurgeService) {}

  private check(z: ZoneDto): ZoneDto {
    const max = maxSurgeBps() / 10_000;
    if (z.multiplier > max) throw new BadRequestException({ code: 'surge_too_high', message: `The most a surge area may charge is ${max} times the fare.` });
    if (z.startMinute === z.endMinute) throw new BadRequestException({ code: 'bad_hours', message: 'The start and end time cannot be the same.' });
    return z;
  }

  @Roles('support', 'finance', 'admin') @Get() list() { return this.surge.list(); }
  @Roles('admin') @Post() create(@CurrentUser() me: Principal, @Body() dto: ZoneDto) { return this.surge.create(this.check(dto), me.id); }
  @Roles('admin') @Put(':id') update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ZoneDto) { return this.surge.update(id, this.check(dto)); }
  @Roles('admin') @Delete(':id') @HttpCode(204) async remove(@Param('id', ParseUUIDPipe) id: string) { await this.surge.remove(id); }
}
