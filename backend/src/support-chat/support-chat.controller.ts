import { Body, Controller, Get, HttpCode, Module, NotFoundException, Post } from '@nestjs/common';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { CurrentUser, Principal, Roles } from '../auth/auth.types';
import { RateLimit } from '../common/rate-limit';
import { SupportModule } from '../support/support.module';
import { SupportChatService, chatEnabled } from './support-chat.service';

class AskDto { @IsString() @MinLength(1) @MaxLength(500) message!: string; }

const off = () => new NotFoundException({ code: 'chat_off', message: 'The help chat is not available. Use Report a problem to reach us.' });

/** The help chat in the rider and driver apps. Off unless SUPPORT_BOT=rules; "Report a problem" works either way. */
@Controller('support/chat')
@Roles('rider', 'driver')
export class SupportChatController {
  constructor(private readonly chat: SupportChatService) {}

  @Get()
  async open(@CurrentUser() me: Principal) {
    return { enabled: chatEnabled(), messages: chatEnabled() ? await this.chat.history(me.id) : [] };
  }

  @Post() @HttpCode(200) @RateLimit({ limit: 30, windowSeconds: 60 })
  ask(@CurrentUser() me: Principal, @Body() dto: AskDto) {
    if (!chatEnabled()) throw off();
    return this.chat.ask(me.id, me.role as 'rider' | 'driver', dto.message);
  }

  /** "Talk to a person": makes a normal support ticket from what was typed. */
  @Post('handoff') @HttpCode(200) @RateLimit({ limit: 10, windowSeconds: 600 })
  handoff(@CurrentUser() me: Principal) {
    if (!chatEnabled()) throw off();
    return this.chat.handoff(me.id, me.role as 'rider' | 'driver');
  }
}

@Module({ imports: [SupportModule], controllers: [SupportChatController], providers: [SupportChatService], exports: [SupportChatService] })
export class SupportChatModule {}
