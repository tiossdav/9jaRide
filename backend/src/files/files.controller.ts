import { Controller, Get, Header, Param, ParseUUIDPipe, Post, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { CurrentUser, Principal, Roles } from '../auth/auth.types';
import { AuditReads, StaffAuditInterceptor } from '../common/audit.interceptor';
import { RateLimit } from '../common/rate-limit';
import { FilesService, MAX_UPLOAD_BYTES } from './files.service';

@Controller('files')
export class FilesController {
  constructor(private readonly files: FilesService) {}

  /** Send one photo or PDF as the form field "file". The answer is the id to attach it to an application (or, for a rider, to use as the profile photo). */
  @Roles('driver', 'rider', 'admin', 'business') @Post() @RateLimit({ limit: 30, windowSeconds: 600 })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  upload(@CurrentUser() me: Principal, @UploadedFile() file?: { buffer: Buffer }) {
    return this.files.save(me.id, file?.buffer, me.kind);
  }

  // A team member opening somebody's document (a licence, a photo of their face) is written to the audit trail; a person reading their own file is not.
  // The bytes are returned (not sent from inside), so the trail entry is made before the answer goes out.
  @Get(':id') @AuditReads() @UseInterceptors(StaffAuditInterceptor) @Header('X-Content-Type-Options', 'nosniff') @Header('Cache-Control', 'private, max-age=600')
  async download(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const f = await this.files.read(id, me);
    res.type(f.mimeType);
    return new StreamableFile(f.bytes);
  }
}
