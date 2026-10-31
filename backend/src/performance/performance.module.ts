import { Controller, Get, Inject, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { Pool } from 'pg';
import { Roles } from '../auth/auth.types';
import { PG_POOL } from '../common/infra.module';
import { cancellationStatus, complianceStatus, completionStatus, overallStatus, peerMedian, ratingStatus, revenueStatus } from './performance.rules';

type Period = 'day' | 'week' | 'month';
const WINDOW: Record<Period, string> = { day: '1 day', week: '7 days', month: '30 days' };
/** Completion and cancellation are weekly or monthly: a single day says too little. */
const RATE_WINDOW: Record<Period, string> = { day: '7 days', week: '7 days', month: '30 days' };

class PerfQuery {
  @IsOptional() @IsIn(['day', 'week', 'month']) period?: Period;
  @IsOptional() @IsString() @MaxLength(80) search?: string;
}

/**
 * How drivers are doing: revenue (daily, weekly or monthly, against drivers in the same area working similar hours), trips completed, the rolling rating with how many
 * ratings stand behind it, cancellations, and safety and compliance. Each measure is good, watch or poor, or unknown when too little stands behind it. There is no single
 * score: one word for the whole driver (the worst of what is known) and the measures beside it. Critical safety issues are flagged apart and never averaged away.
 */
@Injectable()
export class PerformanceService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  private async rows(period: Period, search?: string, limit = 500, driverId?: string) {
    const { rows } = await this.pool.query(
      `WITH r AS (
         SELECT r.driver_id, r.status, r.created_at, f.total_kobo, f.duration_s,
                round(ST_Y(r.pickup::geometry)::numeric, 1)::text || ',' || round(ST_X(r.pickup::geometry)::numeric, 1)::text AS cell
           FROM rides r LEFT JOIN ride_fares f ON f.ride_id = r.id
          WHERE r.driver_id IS NOT NULL AND r.created_at >= now() - $2::interval AND r.status IN ('TRIP_COMPLETED', 'CANCELLED_BY_DRIVER', 'CANCELLED_BY_RIDER')
       ), agg AS (
         SELECT driver_id,
                count(*) FILTER (WHERE status = 'TRIP_COMPLETED' AND created_at >= now() - $1::interval)::int AS trips,
                COALESCE(sum(total_kobo) FILTER (WHERE status = 'TRIP_COMPLETED' AND created_at >= now() - $1::interval), 0)::bigint AS revenue,
                COALESCE(sum(duration_s) FILTER (WHERE status = 'TRIP_COMPLETED' AND created_at >= now() - $1::interval), 0)::bigint AS trip_s,
                count(*) FILTER (WHERE status = 'TRIP_COMPLETED')::int AS completed,
                count(*) FILTER (WHERE status = 'CANCELLED_BY_DRIVER')::int AS cancelled,
                count(*)::int AS accepted,
                mode() WITHIN GROUP (ORDER BY cell) AS area
           FROM r GROUP BY driver_id
       )
       SELECT u.id, u.full_name, u.phone, a.trips, a.revenue, a.trip_s, a.completed, a.cancelled, a.accepted, a.area,
              rt.avg_stars, rt.n AS ratings,
              (SELECT count(*)::int FROM sos_events s JOIN rides rr ON rr.id = s.ride_id WHERE rr.driver_id = u.id AND s.created_at > now() - interval '90 days') AS sos,
              (SELECT count(*)::int FROM support_tickets t JOIN rides rr ON rr.id = t.ride_id WHERE rr.driver_id = u.id AND t.raised_role = 'rider' AND t.topic = 'safety' AND t.created_at > now() - interval '90 days') AS safety_reports,
              (SELECT count(*)::int FROM trip_distance_checks c JOIN rides rr ON rr.id = c.ride_id WHERE rr.driver_id = u.id AND c.flagged AND c.reviewed_at IS NULL) AS distance_flags,
              (SELECT to_char(min(d.expires_on), 'YYYY-MM-DD') FROM application_documents d WHERE d.expires_on IS NOT NULL AND d.kind IN ('drivers_licence', 'insurance', 'road_worthiness')
                 AND d.application_id = (SELECT id FROM driver_applications WHERE driver_id = u.id AND status = 'APPROVED' ORDER BY created_at DESC LIMIT 1)) AS earliest_expiry
         FROM agg a JOIN users u ON u.id = a.driver_id
         LEFT JOIN LATERAL (SELECT avg(stars)::float8 AS avg_stars, count(*)::int AS n FROM (SELECT stars FROM ride_ratings WHERE ratee_id = u.id AND direction = 'rider_to_driver' ORDER BY created_at DESC LIMIT 100) x) rt ON true
        WHERE ($3::text IS NULL OR u.full_name ILIKE $3 OR u.phone ILIKE $3) AND ($5::uuid IS NULL OR u.id = $5)
        ORDER BY a.revenue DESC LIMIT $4`,
      [WINDOW[period], RATE_WINDOW[period], search?.trim() ? `%${search.trim().replace(/[%_\\]/g, '\\$&')}%` : null, limit, driverId ?? null]);
    return rows;
  }

  async list(period: Period, search?: string, driverId?: string) {
    const rows = await this.rows(period, search, 500, driverId);
    // peers are found among everyone, not only among those the search shows
    const everyone = await this.rows(period, undefined, 20_000);
    const own = (r: any) => ({ id: r.id as string, area: r.area as string, hours: Number(r.trip_s) / 3600, revenuePerHour: Number(r.trip_s) > 0 ? Number(r.revenue) / (Number(r.trip_s) / 3600) : 0 });
    const pool = everyone.map(own);
    const today = new Date().toISOString().slice(0, 10);
    return rows.map((r) => {
      const me = own(r);
      const peer = peerMedian(me, pool);
      const ratio = peer.median && peer.median > 0 && me.hours >= 1 ? me.revenuePerHour / peer.median : null;
      const compliance = complianceStatus({ sos: r.sos, safetyReports: r.safety_reports, distanceFlags: r.distance_flags, earliestExpiry: r.earliest_expiry }, today);
      const measures = {
        revenue: revenueStatus(ratio),
        completion: completionStatus(r.completed, r.accepted),
        cancellation: cancellationStatus(r.cancelled, r.accepted),
        rating: ratingStatus(r.avg_stars, r.ratings),
        safety: compliance.status,
      };
      return {
        driver: { id: r.id as string, name: r.full_name as string, phone: r.phone as string },
        area: r.area as string,
        revenue: { kobo: Number(r.revenue), trips: r.trips as number, hoursOnTrips: Math.round(me.hours * 10) / 10, perHourKobo: Math.round(me.revenuePerHour), peerMedianPerHourKobo: peer.median == null ? null : Math.round(peer.median), peers: peer.peers, vsPeers: ratio == null ? null : Math.round(ratio * 100) / 100 },
        completion: { completed: r.completed as number, accepted: r.accepted as number, rate: r.accepted ? Math.round((r.completed / r.accepted) * 1000) / 10 : null },
        cancellation: { cancelled: r.cancelled as number, rate: r.accepted ? Math.round((r.cancelled / r.accepted) * 1000) / 10 : null },
        rating: { average: r.avg_stars == null ? null : Math.round(r.avg_stars * 100) / 100, count: r.ratings as number },
        safety: { critical: compliance.critical, reasons: compliance.reasons },
        measures, overall: overallStatus(Object.values(measures)),
      };
    });
  }

  /** One driver, with the last eight days, weeks or months of revenue and trips, for the page that shows how they are trending. */
  async detail(driverId: string, period: Period) {
    const [row] = await this.list(period, undefined, driverId);
    if (!row) throw new NotFoundException('that driver has no trips in this period');
    const unit = period;
    const { rows } = await this.pool.query(
      `SELECT date_trunc($2, r.created_at) AS bucket, count(*) FILTER (WHERE r.status = 'TRIP_COMPLETED')::int AS completed, count(*) FILTER (WHERE r.status = 'CANCELLED_BY_DRIVER')::int AS cancelled,
              COALESCE(sum(f.total_kobo) FILTER (WHERE r.status = 'TRIP_COMPLETED'), 0)::bigint AS revenue
         FROM rides r LEFT JOIN ride_fares f ON f.ride_id = r.id
        WHERE r.driver_id = $1 AND r.created_at >= date_trunc($2, now()) - ('7 ' || $2)::interval GROUP BY 1 ORDER BY 1`, [driverId, unit]);
    return { ...row, series: rows.map((b) => ({ at: b.bucket, completed: b.completed as number, cancelled: b.cancelled as number, revenueKobo: Number(b.revenue) })) };
  }
}

@Controller('admin/performance')
@Roles('support', 'finance', 'admin')
export class PerformanceController {
  constructor(private readonly perf: PerformanceService) {}
  @Get() list(@Query() q: PerfQuery) { return this.perf.list(q.period ?? 'week', q.search); }
  @Get(':driverId') detail(@Param('driverId', ParseUUIDPipe) id: string, @Query() q: PerfQuery) { return this.perf.detail(id, q.period ?? 'week'); }
}

@Module({ controllers: [PerformanceController], providers: [PerformanceService] })
export class PerformanceModule {}
