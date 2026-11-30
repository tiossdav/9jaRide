import { Logger, Module } from '@nestjs/common';
import { FleetEngineController } from './fleet-engine.controller';
import { adminTokenProvider, FleetEngineClient } from './fleet-engine-client';
import { serviceAccountFromEnv } from './fleet-engine-auth';
import { FLEET_ENGINE_ADMIN, FLEET_ENGINE_BILLING, FleetEngineSyncService } from './fleet-engine-sync.service';
import { FleetEngineSyncWorker } from './fleet-engine-sync.worker';
import { FleetEngineService } from './fleet-engine.service';

/** The Google Cloud project Fleet Engine lives in: FLEET_ENGINE_PROJECT_ID, or the project in the driver or consumer account's address (name@PROJECT.iam.gserviceaccount.com). */
export function fleetEngineProjectId(env: NodeJS.ProcessEnv = process.env): string | null {
  const set = env.FLEET_ENGINE_PROJECT_ID?.trim();
  if (set) return set;
  const email = (serviceAccountFromEnv('driver', env) ?? serviceAccountFromEnv('consumer', env))?.clientEmail ?? '';
  return /@([a-z0-9-]+)\.iam\.gserviceaccount\.com$/.exec(email)?.[1] ?? null;
}

@Module({
  controllers: [FleetEngineController],
  providers: [
    FleetEngineService, FleetEngineSyncService, FleetEngineSyncWorker,
    {
      // reporting finished trips to Google for billing: its own switch, because it is what starts the paid meter (see docs/FLEET_ENGINE.md)
      provide: FLEET_ENGINE_BILLING,
      useFactory: () => process.env.FLEET_ENGINE_SYNC === 'on' && process.env.FLEET_ENGINE_BILLING === 'on',
    },
    {
      // the server's own admin client: only when the sync is switched on, so a server without it behaves exactly as before
      provide: FLEET_ENGINE_ADMIN,
      useFactory: () => {
        if (process.env.FLEET_ENGINE_SYNC !== 'on') return null;
        const project = fleetEngineProjectId();
        if (!project) { new Logger('FleetEngine').error('FLEET_ENGINE_SYNC is on but the project is unknown: set FLEET_ENGINE_PROJECT_ID'); return null; }
        new Logger('FleetEngine').log(`Fleet Engine sync is ON for project ${project}`);
        return new FleetEngineClient(project, adminTokenProvider());
      },
    },
  ],
  exports: [FleetEngineService, FleetEngineSyncService],
})
export class FleetEngineModule {}
