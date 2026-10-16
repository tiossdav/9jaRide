import { Module } from '@nestjs/common';
import { MessagesModule } from '../messages/messages.module';
import { DriverVehicleSavingsController, VehicleSavingsAdminController } from './vehicle-savings.controller';
import { VehicleSavingsService } from './vehicle-savings.service';

@Module({
  imports: [MessagesModule],
  controllers: [VehicleSavingsAdminController, DriverVehicleSavingsController],
  providers: [VehicleSavingsService],
  exports: [VehicleSavingsService],
})
export class VehicleSavingsModule {}
