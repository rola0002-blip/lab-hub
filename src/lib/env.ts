import { z } from 'zod'
import { isValidVapidSubject } from './push-subject'

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  APP_URL: z.string().url().default('http://localhost:3000'),
  BETTER_AUTH_SECRET: z.string().min(32),
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().default(''),
  SMTP_PASS: z.string().default(''),
  SMTP_FROM: z.string().default('LabHub <no-reply@localhost>'),
  VAPID_PUBLIC_KEY: z.string().default(''),
  VAPID_PRIVATE_KEY: z.string().default(''),
  // Optional contact URI signed into every web push (the VAPID `sub` claim): a mailto:
  // address or an https: URL. Unset/blank ⇒ derived from APP_URL (src/lib/push-subject.ts).
  // Apple's push service answers 403 BadJwtToken for a name that is not public (localhost,
  // *.local …), so set this when APP_URL is not a public https URL.
  VAPID_SUBJECT: z
    .string()
    .optional()
    .refine((v) => !v || !v.trim() || isValidVapidSubject(v.trim()), { message: 'must be a mailto: address or an https: URL' }),
  // Max sign-in + sign-up attempts per 60 s in better-auth's per-IP rate limiter
  // (src/lib/auth.ts). Behind the SP7 Cloudflare tunnel, AUTH_TRUSTED_IP_HEADER=cf-connecting-ip
  // makes the limiter genuinely per-client, so the code default of 10 is correct in production
  // (the SP6 LAN workaround value of 100 is retired). Default 10 also preserves dev/e2e
  // behaviour; the password-reset bucket stays fixed at 5/300 s.
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  // Optional. When set (production value: 'cf-connecting-ip'), better-auth reads ONLY this
  // header for the client IP (rate-limit key + session.ipAddress). CF-Connecting-IP is a single,
  // Cloudflare-set, unspoofable value, so per-client limiting works behind the tunnel with no
  // trustedProxies. Unset/blank ⇒ better-auth keeps its x-forwarded-for default (dev behaviour).
  // Consumed via trustedIpConfig() in src/lib/auth.ts.
  AUTH_TRUSTED_IP_HEADER: z.string().optional(),
  // Optional one-time bootstrap gate (SP7 F1). When set, provisioning the first admin requires
  // presenting this exact token (setup wizard field), so an un-invited internet party cannot
  // seize workspace admin over the public tunnel before setup is complete. Unset/blank ⇒ gate
  // disabled ⇒ current behaviour (Mac dev + existing deployments unaffected). Consumed at call
  // time in src/lib/setup-token.ts (auth.ts before-hook + setup/actions.ts).
  SETUP_TOKEN: z.string().optional(),
  DISABLE_JOBS: z
    .string()
    .optional()
    .transform((v) => v === '1' || v === 'true'),
})

export type Env = z.infer<typeof schema>

export function parseEnv(raw: Record<string, string | undefined>): Env {
  const r = schema.safeParse(raw)
  if (!r.success) throw new Error(`Invalid environment: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')} (check DATABASE_URL, BETTER_AUTH_SECRET, and .env)`)
  return r.data
}

export const env: Env = parseEnv(process.env)
