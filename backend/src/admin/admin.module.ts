import { Module } from '@nestjs/common';
import { MessagesModule } from '../messages/messages.module';
import { AuthModule } from '../auth/auth.module';
import { LedgerModule } from '../ledger/ledger.module';
import { PaymentsModule } from '../payments/payments.module';
import { FleetModule } from '../fleet/fleet.module';
import { NinModule } from '../nin/nin.module';
import { FilesModule } from '../files/files.module';
import { VehiclePlansModule } from '../vehicle-plans/vehicle-plans.module';
import { VehicleSavingsModule } from '../vehicle-savings/vehicle-savings.module';
import { ApplicationDraftsModule } from '../application-drafts/application-drafts.module';
import { VerificationModule } from '../verification/verification.module';
import { AdjustmentsService } from './adjustments.service';
import { AdminDriversController, AdminMoneyController, DriverApplicationController } from './admin.controller';
import { DriverApplicationsService } from './driver-applications.service';
import { PaymentExceptionsService } from './payment-exceptions.service';

@Module({
  imports: [MessagesModule, AuthModule, LedgerModule, PaymentsModule, VehiclePlansModule, VehicleSavingsModule, FilesModule, NinModule, FleetModule, ApplicationDraftsModule, VerificationModule],
  controllers: [DriverApplicationController, AdminDriversController, AdminMoneyController],
  providers: [AdjustmentsService, DriverApplicationsService, PaymentExceptionsService],
})
export class AdminModule {}
