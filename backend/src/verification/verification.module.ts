import { Module } from '@nestjs/common';
import { LicenceCheckService } from './licence-check.service';
import { LICENCE_VERIFIER, LicenceVerifier, StubLicenceVerifier } from './licence.verifier';
import { QoreIdLicenceVerifier, qoreIdConfigFromEnv } from './qoreid.verifier';
import { VerificationController } from './verification.controller';

/** LICENCE_PROVIDER: "off" (default, nothing is checked and nothing blocks), "stub" (tests and demos), "qoreid". */
export function licenceVerifierFromEnv(): LicenceVerifier | null {
  const which = (process.env.LICENCE_PROVIDER ?? 'off').toLowerCase();
  if (which === 'off') return null;
  if (which === 'stub') return new StubLicenceVerifier();
  if (which === 'qoreid') return new QoreIdLicenceVerifier(qoreIdConfigFromEnv());
  throw new Error(`LICENCE_PROVIDER "${which}" is not known. Use off, stub or qoreid.`);
}

@Module({
  controllers: [VerificationController],
  providers: [LicenceCheckService, { provide: LICENCE_VERIFIER, useFactory: licenceVerifierFromEnv }],
  exports: [LicenceCheckService],
})
export class VerificationModule {}
