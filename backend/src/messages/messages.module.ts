import { Controller, Get, HttpCode, Injectable, Logger, Module, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CurrentUser, Principal, Roles } from '../auth/auth.types';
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

/** Tries the texts and emails that failed again, every ten minutes, a few times, for a day. */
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
}

@Module({
  imports: [PushModule],
  controllers: [MessagesController],
  providers: [
    MessagesService, MessagesWorker,
    // Both go through Termii. Texts need TERMII_API_KEY; email also needs TERMII_EMAIL_CONFIG_ID and TERMII_EMAIL_TEMPLATE_ID. Without them that channel is skipped.
    { provide: EMAIL_SENDER, useFactory: () => new TermiiEmailSender() },
    { provide: SMS_SENDER, useFactory: () => new TermiiSmsSender() },
  ],
  exports: [MessagesService],
})
export class MessagesModule {}
