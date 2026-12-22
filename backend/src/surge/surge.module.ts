import { Module } from '@nestjs/common';
import { SurgeController } from './surge.controller';
import { SurgeService } from './surge.service';
import { ZoneDemandService } from './zone-demand.service';

@Module({ controllers: [SurgeController], providers: [SurgeService, ZoneDemandService], exports: [SurgeService] })
export class SurgeModule {}
