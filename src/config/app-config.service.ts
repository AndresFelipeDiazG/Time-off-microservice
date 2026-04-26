import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { RawEnv } from './env.schema';

@Injectable()
export class AppConfigService {
  constructor(private readonly cfg: ConfigService<RawEnv, true>) {}

  // ─── Env / runtime ──────────────────────────────────────────────────────────
  get nodeEnv(): RawEnv['NODE_ENV'] {
    return this.cfg.get('NODE_ENV', { infer: true });
  }

  // ─── HTTP ───────────────────────────────────────────────────────────────────
  get httpPort(): number {
    return this.cfg.get('HTTP_PORT', { infer: true });
  }

  get corsOrigins(): string[] {
    const raw = this.cfg.get('CORS_ORIGINS', { infer: true });
    return raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : [];
  }

  // ─── Database ───────────────────────────────────────────────────────────────
  get sqlitePath(): string {
    return this.cfg.get('SQLITE_PATH', { infer: true });
  }

  // ─── HCM ────────────────────────────────────────────────────────────────────
  get hcm() {
    return {
      baseUrl: this.cfg.get('HCM_BASE_URL', { infer: true }),
      apiKey: this.cfg.get('HCM_API_KEY', { infer: true }),
      webhookHmacSecret: this.cfg.get('HCM_WEBHOOK_HMAC_SECRET', { infer: true }),
      timeoutMs: this.cfg.get('HCM_TIMEOUT_MS', { infer: true }),
      circuitBreakerFailures: this.cfg.get('HCM_CIRCUIT_BREAKER_FAILURES', { infer: true }),
      circuitBreakerCooldownMs: this.cfg.get('HCM_CIRCUIT_BREAKER_COOLDOWN_MS', { infer: true }),
      retryBudgetMs: this.cfg.get('HCM_RETRY_BUDGET_MS', { infer: true }),
    } as const;
  }

  // ─── Outbox ─────────────────────────────────────────────────────────────────
  get outbox() {
    return {
      pollIntervalMs: this.cfg.get('OUTBOX_POLL_INTERVAL_MS', { infer: true }),
      batchSize: this.cfg.get('OUTBOX_BATCH_SIZE', { infer: true }),
      maxAttempts: this.cfg.get('OUTBOX_MAX_ATTEMPTS', { infer: true }),
    } as const;
  }

  // ─── Staleness / reconciliation ─────────────────────────────────────────────
  get stalenessTtlSec(): number {
    return this.cfg.get('STALENESS_TTL_SECONDS', { infer: true });
  }

  get reconciliation() {
    return {
      cron: this.cfg.get('RECONCILIATION_CRON', { infer: true }),
      driftThresholdPct: this.cfg.get('DRIFT_THRESHOLD_PCT', { infer: true }),
    } as const;
  }

  // ─── Auth ───────────────────────────────────────────────────────────────────
  get auth() {
    return {
      jwksUri: this.cfg.get('AUTH_JWKS_URI', { infer: true }),
      issuer: this.cfg.get('AUTH_ISSUER', { infer: true }),
      audience: this.cfg.get('AUTH_AUDIENCE', { infer: true }),
    } as const;
  }

  // ─── Observability ──────────────────────────────────────────────────────────
  get observability() {
    return {
      logLevel: this.cfg.get('LOG_LEVEL', { infer: true }),
      otelEndpoint: this.cfg.get('OTEL_EXPORTER_OTLP_ENDPOINT', { infer: true }),
      metricsPort: this.cfg.get('METRICS_PORT', { infer: true }),
    } as const;
  }
}
