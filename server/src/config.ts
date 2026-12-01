import dotenv from 'dotenv';
dotenv.config({ path: '../.env' });
dotenv.config();

const e = process.env;
const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);

export const config = {
  env: e.NODE_ENV ?? 'development',
  port: num(e.PORT, 4000),
  appUrl: (e.APP_URL ?? 'http://localhost:5173').replace(/\/$/, ''),
  databaseUrl: e.DATABASE_URL ?? 'postgres://eduia:eduia@localhost:5432/eduia',
  cookieSecure: e.COOKIE_SECURE === 'true',
  trustProxy: e.TRUST_PROXY === 'true',
  sessionDays: num(e.SESSION_DAYS, 14),
  requireEmailVerification: e.REQUIRE_EMAIL_VERIFICATION === 'true',
  uploadDir: e.UPLOAD_DIR ?? './storage/uploads',
  smtp: {
    host: e.SMTP_HOST || '',
    port: num(e.SMTP_PORT, 587),
    user: e.SMTP_USER || '',
    pass: e.SMTP_PASS || '',
    from: e.SMTP_FROM ?? 'EduIA <no-reply@eduia.local>',
  },
  ai: {
    provider: (e.AI_PROVIDER ?? 'anthropic').toLowerCase(),
    anthropicKey: e.ANTHROPIC_API_KEY || '',
    anthropicModel: e.ANTHROPIC_MODEL ?? 'claude-sonnet-5-5',
    openaiKey: e.OPENAI_API_KEY || '',
    openaiBaseUrl: (e.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/$/, ''),
    openaiModel: e.OPENAI_MODEL ?? 'gpt-4o-mini',
    timeoutMs: num(e.AI_TIMEOUT_MS, 60000),
    maxOutputTokens: num(e.AI_MAX_OUTPUT_TOKENS, 2000),
    temperature: e.AI_TEMPERATURE ? Number(e.AI_TEMPERATURE) : undefined,
  },
};
