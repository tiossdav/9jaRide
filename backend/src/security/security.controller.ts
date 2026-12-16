import { Body, Controller, Get, Global, HttpCode, Module, NotFoundException, Param, ParseIntPipe, Post, Query, UseInterceptors } from '@nestjs/common';
import { IsBooleanString, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { CurrentUser, Principal, Roles } from '../auth/auth.types';
import { StaffAuditInterceptor } from '../common/audit.interceptor';
import { SecurityEventsService } from './security-events.service';

class EventsQuery {
  @IsOptional() @IsBooleanString() reviewed?: string;
  @IsOptional() @IsString() @MaxLength(60) kind?: string;
  @IsOptional() @IsIn(['info', 'warn', 'high']) severity?: string;
}
class ReviewDto { @IsString() @MinLength(2) @MaxLength(500) note!: string; }

/** The security events for a human to look through. Super admins only (the existing admin role). Every review is written to the audit trail. */
@Controller('admin/security')
@Roles('admin')
@UseInterceptors(StaffAuditInterceptor)
export class SecurityController {
  constructor(private readonly events: SecurityEventsService) {}

  @Get('events')
  list(@Query() q: EventsQuery) {
    return this.events.list({ reviewed: q.reviewed === undefined ? undefined : q.reviewed === 'true', kind: q.kind, severity: q.severity });
  }

  @Post('events/:id/review') @HttpCode(204)
  async review(@CurrentUser() me: Principal, @Param('id', ParseIntPipe) id: number, @Body() dto: ReviewDto) {
    if (!(await this.events.review(id, me.id, dto.note))) throw new NotFoundException('no such open event');
  }
}

@Global()
@Module({ controllers: [SecurityController], providers: [SecurityEventsService], exports: [SecurityEventsService] })
export class SecurityModule {}
