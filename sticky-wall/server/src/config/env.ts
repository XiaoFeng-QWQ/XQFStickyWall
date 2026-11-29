import 'dotenv/config'
import { z } from 'zod'

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3000),
  /** 监听地址：容器里填 0.0.0.0；裸机部署建议 127.0.0.1，只让本机 nginx 访问 */
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().default(30),
  GITHUB_CLIENT_ID: z.string().optional(),
  GITHUB_CLIENT_SECRET: z.string().optional(),
  MICROSOFT_CLIENT_ID: z.string().optional(),
  MICROSOFT_CLIENT_SECRET: z.string().optional(),
  /** Entra ID 租户：common（个人 + 多租户）/ organizations / consumers / 租户 ID / 域名 */
  MICROSOFT_TENANT: z.string().regex(/^[A-Za-z0-9.-]+$/).default('common'),
  APP_URL: z.string().default('http://localhost:5173'),
  /** 注册邮箱验证码：有效期 / 同邮箱重发间隔 / 最多输错次数 */
  EMAIL_CODE_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(10),
  EMAIL_CODE_RESEND_SECONDS: z.coerce.number().int().min(10).max(600).default(60),
  EMAIL_CODE_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(20).default(5),
  // —— 邮件（SMTP），留空则不发送，只在日志里打验证码 / 重置链接 ——
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(465),
  SMTP_SECURE: z.string().default('true'),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().default('no-reply@example.com'),
  MAIL_FROM_NAME: z.string().default('XQFStickyWall'),
  ADMIN_URL: z.string().default('http://localhost:5174'),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://localhost:5174'),
})

const parsed = schema.safeParse(process.env)
if (!parsed.success) {
  console.error('❌ 环境变量校验失败：', parsed.error.flatten().fieldErrors)
  process.exit(1)
}

export const env = parsed.data
export const corsOrigins = env.CORS_ORIGINS.split(',').map((s) => s.trim())
