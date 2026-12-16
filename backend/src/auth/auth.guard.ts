import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, Logger, Optional, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { writeAudit } from '../common/audit';
import { SecurityEventsService, RULES } from '../security/security-events.service';
import { PG_POOL, REDIS } from '../common/infra.module';
import { AUDIT_READS } from '../common/audit.interceptor';
import { ALLOW_WHILE_PASSWORD_CHANGE, IS_PUBLIC, NO_PARTNER, ROLES, Role, SELF_SERVICE } from './auth.types';
import { TokensService, revokedKey } from './tokens.service';

export const suspendedKey = (userId: string) => `suspended:${userId}`;

/**
 * Global guard: every route needs a valid access token unless it is marked @Public(), and a route marked
 * @Roles(...) additionally needs one of those roles. Forgetting a decorator therefore fails closed.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly log = new Logger(AuthGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokensService,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(PG_POOL) private readonly pool: Pool,
    @Optional() private readonly security?: SecurityEventsService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers?.authorization;
    const match = header ? /^Bearer (.+)$/i.exec(header) : null;
    if (!match) throw new UnauthorizedException('missing bearer token');
    const principal = this.tokens.verifyAccess(match[1]);

    // Two things are remembered in the cache so they take effect at once, though the access token itself is valid for a few more minutes:
    // a suspended account (riders and drivers), and "signed out everywhere" (also used when a team member is switched off or given another role).
    const cutKey = revokedKey(principal.kind, principal.id);
    const [suspended, cut] = principal.kind === 'user' ? await this.redis.mget(suspendedKey(principal.id), cutKey) : [null, await this.redis.get(cutKey)];
    if (suspended) throw new ForbiddenException('this account is suspended');
    if (cut && principal.issuedMs !== undefined && principal.issuedMs <= Number(cut)) throw new UnauthorizedException('invalid or expired token');
    req.principal = principal;

    // A team member still on the one-time password they were given may only see who they are and choose their own.
    if (principal.mustChangePassword && !this.reflector.getAllAndOverride<boolean>(ALLOW_WHILE_PASSWORD_CHANGE, targets)) {
      throw new ForbiddenException({ code: 'password_change_required', message: 'choose your own password first' });
    }

    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES, targets);
    // A partner is a look-only account: they may READ whatever an admin may read, and nothing else. They get through only to a GET (or HEAD) on a route
    // that an admin may use, minus the routes that show a person's private details (AuditReads) or are marked NoPartner, or to the few routes about their own
    // sign-in. A route that names no role at all (open to any signed-in person), and every route that changes anything, is closed to them, including a write
    // route added later by mistake: this one rule keeps "look only" true as the code grows. Each look is written to the audit trail.
    if (principal.role === 'partner') {
      if (!this.partnerMayUse(req.method, roles, targets)) {
        await this.recordDenial(req, principal);
        throw new ForbiddenException('you do not have access to this');
      }
      await this.recordLook(req, principal);
      return true;
    }
    if (roles && !roles.includes(principal.role)) {
      await this.recordDenial(req, principal);
      throw new ForbiddenException('you do not have access to this');
    }
    return true;
  }

  private partnerMayUse(method: string, roles: Role[] | undefined, targets: any[]): boolean {
    if (this.reflector.getAllAndOverride<boolean>(SELF_SERVICE, targets)) return true;
    if (method !== 'GET' && method !== 'HEAD') return false;
    if (!roles?.includes('admin')) return false;
    return !this.reflector.getAllAndOverride<boolean>(AUDIT_READS, targets) && !this.reflector.getAllAndOverride<boolean>(NO_PARTNER, targets);
  }

  /** What a partner looked at, written before the answer goes back. A note that cannot be written is logged, and does not stop a read. */
  private async recordLook(req: any, principal: { id: string; role: string }): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'HEAD') return; // their own sign-in routes (choose a password, sign out) are not looks
    await writeAudit(this.pool, {
      staffId: principal.id, method: req.method, path: req.route?.path ?? req.path, params: { params: req.params }, statusCode: null, ip: req.ip ?? null,
      role: principal.role, userAgent: req.headers?.['user-agent'] ?? null, requestId: req.id ?? null, target: typeof req.params?.id === 'string' ? req.params.id : null, outcome: 'ok',
    }).catch((e) => this.log.error(`audit write failed for a partner's look: ${e}`));
  }

  /** A team member turned away from a route their role does not allow is written to the audit trail. The refusal stands even if the note cannot be written. */
  private async recordDenial(req: any, principal: { id: string; kind: string; role: string }): Promise<void> {
    if (principal.kind !== 'staff') return;
    void this.security?.countRepeats(`staff-denied:${principal.id}`, RULES.staffDeniedWindowSeconds, RULES.staffDeniedCount, { kind: 'staff_probing_routes', severity: 'high', response: 'flag', subjectKind: 'staff', subjectId: principal.id, ip: req.ip ?? null, details: { role: principal.role } });
    await writeAudit(this.pool, {
      staffId: principal.id,
      method: req.method,
      path: req.route?.path ?? req.path,
      params: { params: req.params },
      statusCode: 403,
      ip: req.ip ?? null,
      role: principal.role,
      userAgent: req.headers?.['user-agent'] ?? null,
      requestId: req.id ?? null,
      target: typeof req.params?.id === 'string' ? req.params.id : null,
      outcome: 'denied',
    }).catch((e) => this.log.error(`audit write failed for a refused request: ${e}`));
  }
}
