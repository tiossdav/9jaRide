import { Logger, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { RateLimitGuard } from '../common/rate-limit';
import { MessagesModule } from '../messages/messages.module';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { EmailVerificationController } from './email-verification.controller';
import { EmailVerificationService } from './email-verification.service';
import { OTP_SENDER, OtpSender, otpTestMode } from './auth.types';
import { OtpService } from './otp.service';
import { TermiiOtpSender, termiiConfigFromEnv } from './termii.sender';
import { TokensService } from './tokens.service';
import { UserPasswordController } from './user-password.controller';
import { UserPasswordService } from './user-password.service';

// Live codes go out through Termii when TERMII_API_KEY is set. In test mode (the default) the code is always 0000 and
// nothing is sent. Live mode without a Termii key refuses to "send" in production, so a missing provider fails loudly
// and never leaks codes into logs.
const log = new Logger('OtpSender');
const termii = termiiConfigFromEnv();
const otpSender: OtpSender = termii
  ? new TermiiOtpSender(termii)
  : {
      emailAvailable: () => false,
      send: async (phone, code, channel) => {
        if (otpTestMode()) return; // nothing to send: the code is the fixed test code
        if (process.env.NODE_ENV === 'production') throw new Error('no SMS provider is configured: set TERMII_API_KEY');
        log.warn(`[stub] ${channel} code for ${phone}: ${code}`);
      },
    };

@Module({
  imports: [MessagesModule],
  controllers: [AuthController, EmailVerificationController, UserPasswordController],
  providers: [
    AuthService,
    OtpService,
    UserPasswordService,
    EmailVerificationService,
    TokensService,
    { provide: OTP_SENDER, useValue: otpSender },
    // Order matters: sign-in is checked first (so the rate limit can count per person), then the ceiling on how often a route may be called.
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
  exports: [AuthService, TokensService, EmailVerificationService],
})
export class AuthModule {}
