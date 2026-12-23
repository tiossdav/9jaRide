import { Body, Controller, Get, HttpCode, Injectable, Logger, Module, Param, ParseUUIDPipe, Post, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { FileInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Request, Response } from 'express';
import { CurrentUser, Principal, NoPartner, Roles } from '../auth/auth.types';
import { StaffAuditInterceptor } from '../common/audit.interceptor';
import { MAX_SEGMENT_BYTES, RecordingsService, storageFromEnv } from './recordings.service';
import { Pool } from 'pg';
import { PG_POOL } from '../common/infra.module';

class AcceptDto { @IsString() @MaxLength(60) version!: string; }
class SegmentDto {
  @Type(() => Number) @IsInt() @Min(0) @Max(500) segmentNo!: number;
  @IsDateString() startedAt!: string;
  @IsDateString() endedAt!: string;
}
class ListQuery {
  @IsOptional() @IsString() @MaxLength(80) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
  /** 1: count and page by trip, and give every piece of each trip on the page. */
  @IsOptional() @IsIn(['0', '1']) grouped?: string;
}
class IncidentDto { @IsOptional() @IsString() @MaxLength(120) reference?: string; }

/** The driver's side: the notice they agree to, and sending the audio of a trip they are on. */
@Controller('driver')
export class DriverRecordingsController {
  constructor(private readonly recordings: RecordingsService) {}

  @Roles('driver') @Get('recording/policy')
  policy(@CurrentUser() me: Principal) { return this.recordings.policyFor(me.id); }

  @Roles('driver') @Post('recording/consent') @HttpCode(200)
  accept(@CurrentUser() me: Principal, @Body() dto: AcceptDto) { return this.recordings.accept(me.id, dto.version); }

  @Roles('driver') @Post('rides/:id/recordings') @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_SEGMENT_BYTES, files: 1 } }))
  upload(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) rideId: string, @Body() dto: SegmentDto, @UploadedFile() file?: { buffer: Buffer }) {
    return this.recordings.save(me.id, rideId, { segmentNo: dto.segmentNo, startedAt: new Date(dto.startedAt), endedAt: new Date(dto.endedAt), bytes: file?.buffer });
  }
}

/** Super-admins only. Searching lists; listening and downloading are each written to the audit log before any audio is sent. */
@Controller('admin/recordings')
@Roles('admin')
@NoPartner() // a trip's audio is the most private thing the platform holds
export class AdminRecordingsController {
  constructor(private readonly recordings: RecordingsService) {}

  @Get()
  list(@Query() q: ListQuery) { return this.recordings.list({ ...q, grouped: q.grouped === '1' }); }

  @Get(':id/audio')
  async audio(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Query('download') download: string | undefined, @Req() req: Request, @Res() res: Response) {
    const rec = await this.recordings.open(id); // fails (404 / 410 / 503) before anything is logged as heard
    await this.recordings.audit(me.id, download === '1' ? 'download' : 'play', id, req.ip ?? null);
    res.set({
      'Content-Type': 'audio/mp4', 'Content-Length': String(rec.bytes.length), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `${download === '1' ? 'attachment' : 'inline'}; filename="trip-${rec.tripCode}-part-${rec.segmentNo + 1}.m4a"`,
    });
    res.send(rec.bytes);
  }

  @Post(':id/incident') @HttpCode(204) @UseInterceptors(StaffAuditInterceptor)
  async incident(@Param('id', ParseUUIDPipe) id: string, @Body() dto: IncidentDto) { await this.recordings.linkIncident(id, dto.reference ?? null); }
}

@Injectable()
export class RecordingsWorker {
  private readonly log = new Logger(RecordingsWorker.name);
  constructor(private readonly recordings: RecordingsService) {}

  @Cron('30 3 * * *')
  async purge() {
    try {
      const n = await this.recordings.purgeExpired();
      if (n) this.log.log(`deleted ${n} expired trip recording(s)`);
    } catch (e) { this.log.error(`retention run failed: ${e}`); }
  }
}

@Module({
  controllers: [DriverRecordingsController, AdminRecordingsController],
  providers: [RecordingsService, RecordingsWorker, { provide: 'RECORDING_STORAGE', inject: [PG_POOL], useFactory: (pool: Pool) => storageFromEnv(process.env, pool) }],
  exports: [RecordingsService],
})
export class RecordingsModule {}
