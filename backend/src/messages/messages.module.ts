import { Body, Controller, Get, HttpCode, Injectable, Logger, Module, Param, ParseUUIDPipe, Post, Put, UseInterceptors } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CurrentUser, Principal, Roles } from '../auth/auth.types';
import { StaffAuditInterceptor } from '../common/audit.interceptor';
import { PushModule } from '../push/push.module';
import { EMAIL_SENDER, SMS_SENDER, TermiiEmailSender, TermiiSmsSender } from './channels';
import { MessagesService } from './messages.service';

/** The person's own Inbox. Only ever their own messages: the owner comes from the sign-in, never from the address. */
@Controller('me/messages')
export class MessagesController {
  constructor(private readonly messages: MessagesService) {}

  @Roles('rider', 'driver') @Get()
  list(@CurrentUser() me: Principal) {
    return this.messages.list(me.id);
  }

  @Roles('rider', 'driver') @Post(':id/read') @HttpCode(204)
  async read(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) id: string) {
    await this.messages.markRead(me.id, id);
  }
}

/** The reminders to drivers who have not sent their application: when they go out is set by an admin. */
@Controller('admin/reminders')
export class ReminderSettingsController {
  constructor(private readonly messages: MessagesService) {}

  @Roles('admin') @Get()
  current() { return this.messages.reminderSettings(); }

  /** Who is waiting for a reminder and the days they go out. Reads only. */
  @Roles('admin') @Get('preview')
  preview() { return this.messages.reminderPreview(); }

  /** Sends reminder 1, 2, 3 or 4 (the weekly one) to the signed-in administrator's own address, to see it arrive. Nobody else gets it. */
  @Roles('admin') @Post('test') @HttpCode(200)
  test(@CurrentUser() me: Principal, @Body() body: { stage?: unknown }) { return this.messages.sendReminderTest(me.id, Number(body?.stage) || 1); }

  @Roles('admin') @Put() @HttpCode(200) @UseInterceptors(StaffAuditInterceptor)
  save(@CurrentUser() me: Principal, @Body() body: { enabled?: unknown; afterDays?: unknown }) {
    return this.messages.saveReminderSettings(me.id, { enabled: body?.enabled, afterDays: body?.afterDays });
  }
}

/** Tries the texts and emails that failed again, every ten minutes, a few times, for a day. Also sends the reminders to drivers who have not sent their application, hourly from 9:00 to 18:00 Lagos time. */
@Injectable()
export class MessagesWorker {
  private readonly log = new Logger(MessagesWorker.name);
  constructor(private readonly messages: MessagesService) {}

  @Cron('*/10 * * * *')
  async retry() {
    try {
      const n = await this.messages.retryFailed();
      if (n) this.log.log(`retried ${n} message delivery(ies)`);
    } catch (e) { this.log.error(`retrying message deliveries failed: ${e}`); }
  }

  /** Every hour from 9:00 to 18:00 Lagos time, so a reminder is close to its day and never goes out at night. */
  @Cron('0 9-18 * * *', { timeZone: 'Africa/Lagos' })
  async remind() {
    const n = await this.messages.remindIncomplete();
    if (n) this.log.log(`sent ${n} reminder(s) to drivers with an unsent application`);
  }
}

@Module({
  imports: [PushModule],
  controllers: [MessagesController, ReminderSettingsController],
  providers: [
    MessagesService, MessagesWorker,
    // Both go through Termii. Texts need TERMII_API_KEY; email also needs TERMII_EMAIL_CONFIG_ID and TERMII_EMAIL_TEMPLATE_ID. Without them that channel is skipped.
    { provide: EMAIL_SENDER, useFactory: () => new TermiiEmailSender() },
    { provide: SMS_SENDER, useFactory: () => new TermiiSmsSender() },
  ],
  exports: [MessagesService],
})
export class MessagesModule {}
