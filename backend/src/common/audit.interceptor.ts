import { CallHandler, ExecutionContext, Inject, Injectable, Logger, NestInterceptor, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Pool } from 'pg';
import { Observable, catchError, from, mergeMap, throwError } from 'rxjs';
import { PG_POOL } from './infra.module';

export const AUDIT_READS = 'auditReads';
/**
 * Marks a GET route whose answer shows a person's private details (identity numbers, documents, home address), so each look by a team member is written
 * to the audit trail, not only each change. Only team members' looks are recorded: a driver reading their own file is not an event for the trail.
 */
export const AuditReads = () => SetMetadata(AUDIT_READS, true);

/** Records every staff request that changes something (and every refusal of one) in the append-only audit log, and each look at a route marked AuditReads. */
@Injectable()
export class StaffAuditInterceptor implements NestInterceptor {
  private readonly log = new Logger(StaffAuditInterceptor.name);

  constructor(@Inject(PG_POOL) private readonly pool: Pool, private readonly reflector: Reflector) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest();
    const res = ctx.switchToHttp().getResponse();
    if (!req.principal) return next.handle();
    if (req.method === 'GET') {
      const watched = this.reflector.getAllAndOverride<boolean>(AUDIT_READS, [ctx.getHandler(), ctx.getClass()]) === true;
      if (!watched || req.principal.kind !== 'staff') return next.handle();
    }
    const write = (status: number) =>
      this.pool
        .query(
          `INSERT INTO staff_audit_log (staff_id, method, path, params, status_code, ip) VALUES ($1, $2, $3, $4, $5, $6)`,
          [req.principal.id, req.method, req.route?.path ?? req.path, JSON.stringify({ params: req.params, body: req.body }), status, req.ip ?? null],
        )
        .catch((e) => this.log.error(`audit write failed: ${e}`));
    // The entry is written BEFORE the answer goes back, so a request that was answered is always in the log.
    return next.handle().pipe(
      mergeMap((value) => from(write(res.statusCode).then(() => value))),
      catchError((e) => from(write(typeof e?.getStatus === 'function' ? e.getStatus() : 500)).pipe(mergeMap(() => throwError(() => e)))),
    );
  }
}
