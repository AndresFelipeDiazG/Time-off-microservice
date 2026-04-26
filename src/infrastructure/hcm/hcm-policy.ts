import {
  ConsecutiveBreaker,
  ExponentialBackoff,
  type IPolicy,
  circuitBreaker,
  handleWhen,
  retry,
  wrap,
} from 'cockatiel';
import { AxiosError } from 'axios';

import type { AppConfigService } from '../../config/app-config.service';

export const HCM_POLICY = Symbol('HCM_POLICY');

/**
 * "Transient" failures we should retry: network errors and 5xx responses.
 * Deterministic 4xx (e.g., insufficient-balance) are NOT retried — the caller
 * maps them to a `REJECTED` outcome.
 */
function isTransient(err: unknown): boolean {
  if (err instanceof AxiosError) {
    if (!err.response) return true; // network / timeout
    return err.response.status >= 500 && err.response.status < 600;
  }
  return false;
}

export function buildHcmPolicy(config: AppConfigService): IPolicy {
  const handler = handleWhen(isTransient);
  const retryPolicy = retry(handler, {
    maxAttempts: 3,
    backoff: new ExponentialBackoff({ initialDelay: 100, maxDelay: 2_000 }),
  });
  const breakerPolicy = circuitBreaker(handler, {
    halfOpenAfter: config.hcm.circuitBreakerCooldownMs,
    breaker: new ConsecutiveBreaker(config.hcm.circuitBreakerFailures),
  });
  return wrap(retryPolicy, breakerPolicy);
}
