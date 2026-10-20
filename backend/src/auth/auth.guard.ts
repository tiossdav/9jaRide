import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import Redis from 'ioredis';
import { REDIS } from '../common/infra.module';
import { ALLOW_WHILE_PASSWORD_CHANGE, IS_PUBLIC, ROLES, Role } from './auth.types';
import { TokensService, revokedKey } from './tokens.service';

export const suspendedKey = (userId: string) => `suspended:${userId}`;

/**
 * Global guard: every route needs a valid access token unless it is marked @Public(), and a route marked
 * @Roles(...) additionally needs one of those roles. Forgetting a decorator therefore fails closed.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokensService,
    @Inject(REDIS) private readonly redis: Redis,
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
    if (roles && !roles.includes(principal.role)) throw new ForbiddenException('you do not have access to this');
    return true;
  }
}
