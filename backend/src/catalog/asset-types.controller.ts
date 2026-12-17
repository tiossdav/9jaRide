import { Body, Controller, Get, HttpCode, Param, Patch, Post, UseInterceptors } from '@nestjs/common';
import { IsArray, IsBoolean, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { CurrentUser, Principal, Roles } from '../auth/auth.types';
import { StaffAuditInterceptor } from '../common/audit.interceptor';
import { AssetTypesService } from './asset-types.service';

class CreateDto {
  @IsString() @Matches(/^[a-z][a-z0-9_]{1,29}$/) code!: string;
  @IsString() @MinLength(2) @MaxLength(40) label!: string;
}
class UpdateDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(40) label?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

class PauseDto {
  @IsBoolean() paused!: boolean;
  /** When resuming: the categories to switch back on. */
  @IsOptional() @IsArray() @IsString({ each: true }) switchOn?: string[];
}

@Controller('admin/asset-types')
@UseInterceptors(StaffAuditInterceptor)
export class AssetTypesController {
  constructor(private readonly types: AssetTypesService) {}

  @Roles('support', 'finance', 'admin') @Get() list() { return this.types.list(); }
  @Roles('support', 'finance', 'admin', 'business') @Get('names') names() { return this.types.names(); }
  @Roles('support', 'finance', 'admin', 'business') @Get('pause') pause() { return this.types.pauseState(); }
  @Roles('admin') @Post('pause') @HttpCode(204) async setPause(@CurrentUser() me: Principal, @Body() dto: PauseDto) { await this.types.setPaused(dto.paused, me.id, dto.switchOn); }
  @Roles('admin') @Post() @HttpCode(204) async create(@Body() dto: CreateDto) { await this.types.create(dto); }
  @Roles('admin') @Patch(':code') @HttpCode(204) async update(@Param('code') code: string, @Body() dto: UpdateDto) { await this.types.update(code, dto); }
}
