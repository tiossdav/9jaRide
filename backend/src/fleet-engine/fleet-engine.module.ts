import { Module } from '@nestjs/common';
import { FleetEngineController } from './fleet-engine.controller';
import { FleetEngineService } from './fleet-engine.service';

@Module({ controllers: [FleetEngineController], providers: [FleetEngineService], exports: [FleetEngineService] })
export class FleetEngineModule {}
