import { Module } from '@nestjs/common';
import { CashIssuesModule } from '../cash-issues/cash-issues.module';
import { FleetModule } from '../fleet/fleet.module';
import { FilesModule } from '../files/files.module';
import { VehiclePlansModule } from '../vehicle-plans/vehicle-plans.module';
import { VehicleSavingsModule } from '../vehicle-savings/vehicle-savings.module';
import { DriverProfileController } from './driver-profile.controller';
import { DriverProfileService } from './driver-profile.service';

@Module({ imports: [CashIssuesModule, FilesModule, VehiclePlansModule, VehicleSavingsModule, FleetModule], controllers: [DriverProfileController], providers: [DriverProfileService] })
export class DriverProfileModule {}
