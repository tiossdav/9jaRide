import { CallHandler, ExecutionContext, Inject, Injectable, Logger, NestInterceptor, ServiceUnavailableException, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Pool } from 'pg';
import { Observable, catchError, from, mergeMap, throwError } from 'rxjs';
import { AuditEntry, outcomeOf, redact, writeAudit } from './audit';
import { PG_POOL } from './infra.module';

export const AUDIT_READS = 'auditReads';
export const AUDIT_CRITICAL = 'auditCritical';
/**
 * Marks a GET route whose answer shows a person's private details (identity numbers, documents, home address), so each look by a team member is written
 * to the audit trail, not only each change. Only team members' looks are recorded: a driver reading their own file is not an event for the trail.
 */
export const AuditReads = () => SetMetadata(AUDIT_READS, true);
/**
 * Marks a route that moves money or changes who may do what. Its record is written BEFORE the action runs, and if that cannot be written the action is
 * refused (503, code audit_unavailable) instead of going ahead unrecorded. The result is written again afterwards, under the same request id.
 */
export const AuditCritical = () => SetMetadata(AUDIT_CRITICAL, true);

/** Records every staff request that changes something (and every refusal of one) in the append-only audit log, and each look at a route marked AuditReads. */
@Injectable()
export class StaffAuditInterceptor implements NestInterceptor {
  private readonly log = new Logger(StaffAuditInterceptor.name);

  constructor(@Inject(PG_POOL) private readonly pool: Pool, private readonly reflector: Reflector) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest();
    const res = ctx.switchToHttp().getResponse();
    if (!req.principal) return next.handle();
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (req.method === 'GET') {
      // every look by a partner is recorded (a partner only ever reads, so the trail of what they looked at is the whole of their activity)
      const watched = this.reflector.getAllAndOverride<boolean>(AUDIT_READS, targets) === true || req.principal.role === 'partner';
      if (!watched || req.principal.kind !== 'staff') return next.handle();
    }
    const critical = req.principal.kind === 'staff' && this.reflector.getAllAndOverride<boolean>(AUDIT_CRITICAL, targets) === true;
    const entry = (status: number | null, outcome: AuditEntry['outcome']): AuditEntry => ({
      staffId: req.principal.id,
      method: req.method,
      path: req.route?.path ?? req.path,
      params: { params: req.params, body: redact(req.body) },
      statusCode: status,
      ip: req.ip ?? null,
      role: req.principal.role,
      userAgent: req.headers?.['user-agent'] ?? null,
      requestId: req.id ?? null,
      target: targetOf(req.params),
      outcome,
      reason: typeof req.body?.reason === 'string' ? req.body.reason : null,
    });
    const write = (status: number) =>
      writeAudit(this.pool, entry(status, outcomeOf(status))).catch((e) => this.log.error(`audit write failed: ${e}`));

    // The entry is written BEFORE the answer goes back, so a request that was answered is always in the log.
    const run = () =>
      next.handle().pipe(
        mergeMap((value) => from(write(res.statusCode).then(() => value))),
        catchError((e) => from(write(typeof e?.getStatus === 'function' ? e.getStatus() : 500)).pipe(mergeMap(() => throwError(() => e)))),
      );
    if (!critical) return run();
    // Money and role changes: no record, no action.
    return from(
      writeAudit(this.pool, entry(null, 'attempt')).catch((e) => {
        this.log.error(`audit write failed, refusing a critical action: ${e}`);
        throw new ServiceUnavailableException({ code: 'audit_unavailable', message: 'The action was not done because it could not be recorded. Try again in a moment.' });
      }),
    ).pipe(mergeMap(run));
  }
}

/** The record a request is about: the id in its address, when there is one. */
function targetOf(params: Record<string, string> | undefined): string | null {
  if (!params) return null;
  const v = params.id ?? Object.values(params)[0];
  return typeof v === 'string' ? v : null;
}
