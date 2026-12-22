import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { requireEnv } from '@csm/config';

/**
 * Chỉ cho service nội bộ gọi (header x-internal-secret đúng INTERNAL_SECRET).
 * API Gateway luôn xoá header này nên request của khách hay nhân viên đều bị từ chối.
 */
@Injectable()
export class InternalOnlyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const secret = req.headers['x-internal-secret'];
    if (!secret || secret !== requireEnv('INTERNAL_SECRET')) {
      throw new ForbiddenException('Endpoint chỉ cho phép gọi nội bộ');
    }
    return true;
  }
}
