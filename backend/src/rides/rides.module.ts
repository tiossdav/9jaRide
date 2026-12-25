import { SupportModule } from '../support/support.module';
import { StopoverService } from './stopover.service';
import { TripSafetyService } from './trip-safety.service';
import { BonusModule } from '../bonus/bonus.module';
import { PushModule } from '../push/push.module';
import { Logger, Module } from '@nestjs/common';
import { DispatchModule } from '../dispatch/dispatch.module';
import { FareModule } from '../fare/fare.module';
import { LedgerModule } from '../ledger/ledger.module';
import { MapsModule } from '../maps/maps.controller';
import { RidesController, AdminTripChecksController, AdminTripReviewsController } from './rides.controller';
import { LocationService } from './location.service';
import { LocationRetentionWorker } from './location-retention.worker';
import { ChatService } from './chat.service';
import { DestinationService } from './destination.service';
import { DestinationModeService } from './destination-mode.service';
import { RidesService } from './rides.service';
import { OpsTripsController } from './ops-trips.controller';
import { SCHEDULE_NOTIFIER, ScheduleNotifier, ScheduledRidesService } from './scheduled-rides.service';
import { ScheduledRidesWorker } from './scheduled-rides.worker';

// Placeholder until push/SMS exist: logs instead of telling the rider.
const logNotifier: ScheduleNotifier = {
  systemCancelled: async (riderId, rideId, reason) => new Logger('ScheduleNotifier').warn(`[stub] rider ${riderId}: ride ${rideId} cancelled: ${reason}`),
};

@Module({
  imports: [DispatchModule, FareModule, LedgerModule, MapsModule, BonusModule, SupportModule, PushModule],
  controllers: [RidesController, AdminTripChecksController, AdminTripReviewsController, OpsTripsController],
  providers: [RidesService, TripSafetyService, StopoverService, LocationService, DestinationModeService, LocationRetentionWorker, ChatService, DestinationService, ScheduledRidesService, ScheduledRidesWorker, { provide: SCHEDULE_NOTIFIER, useValue: logNotifier }],
})
export class RidesModule {}
