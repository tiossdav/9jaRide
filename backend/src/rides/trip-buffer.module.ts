import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Inject } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS } from '../common/infra.module';
import { TrackingService } from './tracking.service';
import { TrailBufferService } from './trail-buffer.service';
import { TrailStore } from './trail-store';
import { bufferSeconds } from './trip-buffer';

/** Saves the buffered trails and running distances to the database every TRIP_BUFFER_SECONDS. One copy of the API does it each time. */
@Injectable()
export class TripBufferWorker {
  private readonly log = new Logger(TripBufferWorker.name);
  constructor(@Inject(REDIS) private readonly redis: Redis, private readonly trail: TrailBufferService, private readonly tracking: TrackingService) {}

  @Interval(30_000)
  async tick(): Promise<void> {
    const every = bufferSeconds();
    if (every === 0) return;
    try {
      if (!(await this.redis.set('lock:trip-buffer', '1', 'EX', every, 'NX'))) return; // done recently
      await this.saveAll();
    } catch (e) {
      this.log.error(`saving the buffered trip data failed: ${e}`);
    }
  }

  async saveAll(): Promise<void> {
    await this.trail.flushAll();
    await this.tracking.syncAll();
  }
}

@Global()
@Module({ providers: [TrailStore, TrackingService, TrailBufferService, TripBufferWorker], exports: [TrailStore, TrackingService, TrailBufferService] })
export class TripBufferModule {}
