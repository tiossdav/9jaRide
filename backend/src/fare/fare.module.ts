import { Module } from '@nestjs/common';
import { FleetModule } from '../fleet/fleet.module';
import { LedgerModule } from '../ledger/ledger.module';
import { VehicleSavingsModule } from '../vehicle-savings/vehicle-savings.module';
import { FareService } from './fare.service';
import { SurgeModule } from '../surge/surge.module';
import { SettlementService } from './settlement.service';

@Module({
  imports: [LedgerModule, FleetModule, VehicleSavingsModule, SurgeModule],
  providers: [FareService, SettlementService],
  exports: [FareService, SettlementService],
})
export class FareModule {}
