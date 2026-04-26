import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';

import { AppConfigService } from '../../../config/app-config.service';

interface ReqShape {
  readonly rawBody?: Buffer;
  readonly headers: Record<string, string | string[] | undefined>;
}

@Injectable()
export class HmacWebhookGuard implements CanActivate {
  constructor(private readonly config: AppConfigService) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<ReqShape>();
    const signature = req.headers['x-hcm-signature'];
    if (typeof signature !== 'string' || !signature.startsWith('sha256=')) {
      throw new UnauthorizedException('Missing or malformed X-HCM-Signature header');
    }
    if (!req.rawBody) {
      throw new UnauthorizedException(
        'Raw request body unavailable (rawBody must be enabled in main.ts)',
      );
    }
    const secret = this.config.hcm.webhookHmacSecret;
    const expected = 'sha256=' + createHmac('sha256', secret).update(req.rawBody).digest('hex');

    const a = Buffer.from(signature, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new UnauthorizedException('Invalid HMAC signature');
    }
    return true;
  }
}
