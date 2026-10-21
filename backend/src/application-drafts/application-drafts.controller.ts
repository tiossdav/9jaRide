import { Body, Controller, Delete, Get, HttpCode, Put } from '@nestjs/common';
import { CurrentUser, Principal, Roles } from '../auth/auth.types';
import { RateLimit } from '../common/rate-limit';
import { ApplicationDraftsService } from './application-drafts.service';

/** The signed-in driver's own draft, and nobody else's: the owner is always the token's user, never something the caller names. */
@Controller('driver/application/draft')
@Roles('driver')
export class ApplicationDraftsController {
  constructor(private readonly drafts: ApplicationDraftsService) {}

  @Get()
  async mine(@CurrentUser() me: Principal) { return { draft: await this.drafts.get(me.id) }; }

  // The form saves itself a moment after each pause in typing, one request at a time; this is far above that, and stops a loop gone wrong.
  @Put() @HttpCode(200) @RateLimit({ limit: 90, windowSeconds: 60 })
  async save(@CurrentUser() me: Principal, @Body() body: { data?: unknown; step?: unknown; baseVersion?: unknown; saveId?: unknown }) {
    return { draft: await this.drafts.put(me.id, { data: body?.data, step: body?.step, baseVersion: body?.baseVersion, saveId: body?.saveId }) };
  }

  @Delete() @HttpCode(204)
  async discard(@CurrentUser() me: Principal) { await this.drafts.remove(me.id); }
}
