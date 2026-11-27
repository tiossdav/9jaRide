import { Controller, Get, Header, Param, ParseUUIDPipe } from '@nestjs/common';
import { CurrentUser, Principal, Roles } from '../auth/auth.types';
import { RateLimit } from '../common/rate-limit';
import { FleetEngineService } from './fleet-engine.service';

/** The apps' Fleet Engine SDKs call these whenever they need a token (the first time, and again as one runs out). */
@Controller()
export class FleetEngineController {
  constructor(private readonly fleetEngine: FleetEngineService) {}

  @Roles('driver') @Get('driver/fleet-engine/token') @RateLimit({ limit: 60, windowSeconds: 600 }) @Header('Cache-Control', 'no-store')
  driver(@CurrentUser() me: Principal) { return this.fleetEngine.driverToken(me.id); }

  @Roles('rider') @Get('rides/:id/fleet-engine/token') @RateLimit({ limit: 60, windowSeconds: 600 }) @Header('Cache-Control', 'no-store')
  rider(@CurrentUser() me: Principal, @Param('id', ParseUUIDPipe) rideId: string) { return this.fleetEngine.riderTripToken(me.id, rideId); }
}
