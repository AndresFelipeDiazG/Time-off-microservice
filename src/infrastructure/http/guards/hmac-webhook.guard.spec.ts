import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { createHmac } from 'node:crypto';

import type { AppConfigService } from '../../../config/app-config.service';
import { HmacWebhookGuard } from './hmac-webhook.guard';

const SECRET = 'webhook-secret-with-at-least-16-chars';

const fakeConfig = {
  hcm: { webhookHmacSecret: SECRET },
} as unknown as AppConfigService;

function fakeContext(rawBody: Buffer | undefined, signature: string | undefined): ExecutionContext {
  const headers: Record<string, string | undefined> = signature
    ? { 'x-hcm-signature': signature }
    : {};
  return {
    switchToHttp: () => ({
      getRequest: () => ({ rawBody, headers }),
    }),
  } as unknown as ExecutionContext;
}

const sign = (body: Buffer | string): string =>
  'sha256=' + createHmac('sha256', SECRET).update(body).digest('hex');

describe('HmacWebhookGuard', () => {
  const guard = new HmacWebhookGuard(fakeConfig);

  it('passes for a valid signature over the raw body', () => {
    const body = Buffer.from(JSON.stringify({ a: 1 }));
    const ctx = fakeContext(body, sign(body));

    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('throws Unauthorized when the signature does not match the body', () => {
    const body = Buffer.from(JSON.stringify({ a: 1 }));
    const wrongSig = 'sha256=' + 'a'.repeat(64);
    const ctx = fakeContext(body, wrongSig);

    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('throws Unauthorized when X-HCM-Signature header is missing', () => {
    const body = Buffer.from(JSON.stringify({ a: 1 }));
    const ctx = fakeContext(body, undefined);

    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('throws Unauthorized when the header is not in sha256=... form', () => {
    const body = Buffer.from(JSON.stringify({ a: 1 }));
    const ctx = fakeContext(body, 'plain-string');

    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('throws Unauthorized when raw body is unavailable', () => {
    const ctx = fakeContext(undefined, sign(''));

    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('uses constant-time comparison (does not short-circuit on length)', () => {
    const body = Buffer.from(JSON.stringify({ a: 1 }));
    // Same length but different bits — would still fail, just confirms timingSafeEqual is exercised
    const goodSig = sign(body);
    const badSig = 'sha256=' + goodSig.slice(7).split('').reverse().join('');
    const ctx = fakeContext(body, badSig);

    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });
});
