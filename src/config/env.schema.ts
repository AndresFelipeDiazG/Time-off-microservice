import Joi from 'joi';

export const envSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'e2e', 'production').default('development'),

  HTTP_PORT: Joi.number().port().default(3000),
  CORS_ORIGINS: Joi.string().default(''),

  SQLITE_PATH: Joi.string().required(),

  HCM_BASE_URL: Joi.string().uri().required(),
  HCM_API_KEY: Joi.string().required(),
  HCM_WEBHOOK_HMAC_SECRET: Joi.string().min(16).required(),
  HCM_TIMEOUT_MS: Joi.number().min(100).default(5000),
  HCM_CIRCUIT_BREAKER_FAILURES: Joi.number().min(1).default(5),
  HCM_CIRCUIT_BREAKER_COOLDOWN_MS: Joi.number().min(1000).default(30_000),
  HCM_RETRY_BUDGET_MS: Joi.number().min(1000).default(86_400_000),

  OUTBOX_POLL_INTERVAL_MS: Joi.number().min(100).default(1000),
  OUTBOX_BATCH_SIZE: Joi.number().min(1).default(20),
  OUTBOX_MAX_ATTEMPTS: Joi.number().min(1).default(20),

  STALENESS_TTL_SECONDS: Joi.number().min(1).default(300),

  RECONCILIATION_CRON: Joi.string().default('0 2 * * *'),
  DRIFT_THRESHOLD_PCT: Joi.number().min(0).max(100).default(5),

  AUTH_JWKS_URI: Joi.string().uri().required(),
  AUTH_ISSUER: Joi.string().required(),
  AUTH_AUDIENCE: Joi.string().required(),

  LOG_LEVEL: Joi.string().valid('fatal', 'error', 'warn', 'info', 'debug', 'trace').default('info'),
  OTEL_EXPORTER_OTLP_ENDPOINT: Joi.string().allow('').default(''),
  METRICS_PORT: Joi.number().port().default(9090),
});

export type RawEnv = {
  NODE_ENV: 'development' | 'test' | 'e2e' | 'production';
  HTTP_PORT: number;
  CORS_ORIGINS: string;
  SQLITE_PATH: string;
  HCM_BASE_URL: string;
  HCM_API_KEY: string;
  HCM_WEBHOOK_HMAC_SECRET: string;
  HCM_TIMEOUT_MS: number;
  HCM_CIRCUIT_BREAKER_FAILURES: number;
  HCM_CIRCUIT_BREAKER_COOLDOWN_MS: number;
  HCM_RETRY_BUDGET_MS: number;
  OUTBOX_POLL_INTERVAL_MS: number;
  OUTBOX_BATCH_SIZE: number;
  OUTBOX_MAX_ATTEMPTS: number;
  STALENESS_TTL_SECONDS: number;
  RECONCILIATION_CRON: string;
  DRIFT_THRESHOLD_PCT: number;
  AUTH_JWKS_URI: string;
  AUTH_ISSUER: string;
  AUTH_AUDIENCE: string;
  LOG_LEVEL: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace';
  OTEL_EXPORTER_OTLP_ENDPOINT: string;
  METRICS_PORT: number;
};
