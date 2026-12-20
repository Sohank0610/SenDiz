import { z } from 'zod';

const isProd = process.env.NODE_ENV === 'production';

const schema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  DATABASE_URL: z.string().min(1),
  APP_URL: z.string().url(),
  UPSTASH_REDIS_REST_URL: z.string().url().optional(),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1).optional(),
  TURNSTILE_SITE_KEY: z.string().optional(),
  TURNSTILE_SECRET_KEY: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().optional(),
  IP_HASH_SALT: z.string().optional(),
  TOKEN_ENCRYPTION_KEY: z.string().optional(),
  R2_BUCKET: z.string().optional(),
});

export type ServerEnv = z.infer<typeof schema>;

let cached: ServerEnv | undefined;

/** Validated server env. In production, rate limiting, Turnstile and email are mandatory. */
export function serverEnv(): ServerEnv {
  if (cached) return cached;
  const env = schema.parse(process.env);
  if (isProd) {
    const missing = (
      [
        'UPSTASH_REDIS_REST_URL',
        'UPSTASH_REDIS_REST_TOKEN',
        'TURNSTILE_SITE_KEY',
        'TURNSTILE_SECRET_KEY',
        'RESEND_API_KEY',
        'EMAIL_FROM',
        'IP_HASH_SALT',
        'TOKEN_ENCRYPTION_KEY',
        'R2_BUCKET',
      ] as const
    ).filter((k) => !env[k]);
    if (missing.length) throw new Error(`Missing required production env: ${missing.join(', ')}`);
  }
  cached = env;
  return env;
}
