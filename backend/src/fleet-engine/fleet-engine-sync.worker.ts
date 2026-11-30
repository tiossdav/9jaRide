import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { FleetEngineSyncService } from './fleet-engine-sync.service';

/** Every few seconds, copies what changed on our rides to Fleet Engine. Does nothing unless FLEET_ENGINE_SYNC=on. Safe on several servers (the service takes a database lock). */
@Injectable()
export class FleetEngineSyncWorker {
  private readonly log = new Logger(FleetEngineSyncWorker.name);
  constructor(private readonly sync: FleetEngineSyncService) {}

  @Interval(3_000)
  async tick() {
    if (!this.sync.enabled) return;
    try { await this.sync.runOnce(); } catch (e) { this.log.error(`Fleet Engine sync pass failed: ${e}`); }
  }
}
