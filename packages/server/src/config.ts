// Every setting comes from an environment variable. .env.example lists them
// all with fake values. Nothing here is ever logged except `describeConfig`,
// which leaves secrets out.

const num = (env: NodeJS.ProcessEnv, key: string, fallback: number, min = 0): number => {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min) throw new Error(`${key} must be a number >= ${min} (got "${raw}")`);
  return n;
};
const list = (raw: string | undefined, fallback: string[]): string[] =>
  raw === undefined ? fallback : raw.split(',').map((s) => s.trim()).filter(Boolean);
const bool = (raw: string | undefined) => raw === '1' || raw === 'true';

export type Config = {
  host: string;
  port: number;
  /** Public base URL of the report host, e.g. https://api.atria.hyphnlabs.com. Report links are built from it. */
  publicBaseUrl: string;
  dataDir: string;
  retentionDays: number;
  /** A finished audit of the same site younger than this is reused instead of crawling again. 0 turns reuse off. */
  reuseHours: number;
  /** Trust Cloudflare's CF-Connecting-IP header for the visitor's IP. Only safe when every request arrives through the tunnel. */
  trustCloudflare: boolean;
  corsOrigins: string[];
  turnstileSecret: string | null;
  turnstileVerifyUrl: string;
  /** Local development only: skip Turnstile when no secret is set. Refused in production. */
  turnstileDisabled: boolean;
  openaiChallenge: string | null;
  queueMax: number;
  limits: {
    webPerIpPerHour: number;
    mcpPerIpPerHour: number;
    globalPerDay: number;
    readsPerIpPerMinute: number;
  };
  audit: {
    timeoutMs: number;
    requestTimeoutMs: number;
    maxRequests: number;
    maxResponseBytes: number;
    concurrency: number;
    /** How long audit_site waits for a result before handing back an id to poll. */
    mcpWaitMs: number;
  };
  /** Local tests only: let audits reach loopback and private addresses. Refused in production. */
  allowPrivateTargets: boolean;
  production: boolean;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production';
  const allowPrivateTargets = bool(env.ATRIA_UNSAFE_ALLOW_PRIVATE_TARGETS);
  const turnstileDisabled = bool(env.TURNSTILE_DISABLED);
  if (production && allowPrivateTargets) throw new Error('ATRIA_UNSAFE_ALLOW_PRIVATE_TARGETS is for local tests and cannot be set when NODE_ENV=production.');
  if (production && turnstileDisabled) throw new Error('TURNSTILE_DISABLED cannot be set when NODE_ENV=production.');
  const turnstileSecret = env.TURNSTILE_SECRET_KEY || null;
  if (production && !turnstileSecret) throw new Error('TURNSTILE_SECRET_KEY is required when NODE_ENV=production.');
  const port = num(env, 'PORT', 8787, 1);
  const publicBaseUrl = (env.PUBLIC_BASE_URL || `http://127.0.0.1:${port}`).replace(/\/+$/, '');
  new URL(publicBaseUrl); // throws on a malformed value
  return {
    host: env.HOST || '127.0.0.1',
    port,
    publicBaseUrl,
    dataDir: env.DATA_DIR || './data',
    retentionDays: num(env, 'REPORT_RETENTION_DAYS', 30, 1),
    reuseHours: num(env, 'REUSE_HOURS', 24),
    trustCloudflare: bool(env.TRUST_CLOUDFLARE),
    corsOrigins: list(env.CORS_ORIGINS, ['https://atria.hyphnlabs.com']),
    turnstileSecret,
    turnstileVerifyUrl: env.TURNSTILE_VERIFY_URL || 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    turnstileDisabled,
    openaiChallenge: env.OPENAI_APPS_CHALLENGE?.trim() || null,
    queueMax: num(env, 'QUEUE_MAX', 20, 1),
    limits: {
      webPerIpPerHour: num(env, 'LIMIT_WEB_PER_IP_PER_HOUR', 3, 1),
      mcpPerIpPerHour: num(env, 'LIMIT_MCP_PER_IP_PER_HOUR', 30, 1),
      globalPerDay: num(env, 'LIMIT_GLOBAL_PER_DAY', 300, 1),
      readsPerIpPerMinute: num(env, 'LIMIT_READS_PER_IP_PER_MINUTE', 120, 1),
    },
    audit: {
      timeoutMs: num(env, 'AUDIT_TIMEOUT_MS', 180_000, 1000),
      requestTimeoutMs: num(env, 'AUDIT_REQUEST_TIMEOUT_MS', 15_000, 100),
      maxRequests: num(env, 'AUDIT_MAX_REQUESTS', 400, 10),
      maxResponseBytes: num(env, 'AUDIT_MAX_RESPONSE_BYTES', 5 * 1024 * 1024, 1024),
      concurrency: num(env, 'AUDIT_CONCURRENCY', 4, 1),
      mcpWaitMs: num(env, 'MCP_WAIT_MS', 90_000, 0),
    },
    allowPrivateTargets,
    production,
  };
}

/** Safe to log: no secrets, only whether they are set. */
export function describeConfig(c: Config) {
  return {
    host: c.host,
    port: c.port,
    publicBaseUrl: c.publicBaseUrl,
    retentionDays: c.retentionDays,
    reuseHours: c.reuseHours,
    trustCloudflare: c.trustCloudflare,
    corsOrigins: c.corsOrigins,
    turnstile: c.turnstileSecret ? 'configured' : c.turnstileDisabled ? 'disabled (local only)' : 'missing',
    openaiChallenge: c.openaiChallenge ? 'configured' : 'not set',
    queueMax: c.queueMax,
    limits: c.limits,
    audit: c.audit,
    allowPrivateTargets: c.allowPrivateTargets,
    production: c.production,
  };
}
