import { Router, type Response } from 'express'
import { z } from 'zod'
import { validate } from '../../middleware/validate'
import { requireAuth, type AuthedRequest } from '../../middleware/auth'
import { authLimiter } from '../../middleware/rateLimit'
import { authService, safeUser } from './service'
import {
  OAUTH_PROVIDERS,
  OAUTH_STATE_COOKIE,
  createLoginCode,
  enabledProviders,
  exchangeLoginCode,
  handleOAuthCallback,
  isOAuthProviderId,
  listBindings,
  peekOAuthFlow,
  startOAuthUrl,
  unlinkAccount,
} from './oauth'
import { prisma } from '../../config/prisma'
import { env } from '../../config/env'
import { logger } from '../../config/logger'
import { audit } from '../../lib/audit'
import { HttpError } from '../../lib/httpError'

export const authRoutes = Router()

const webBase = () => env.APP_URL.replace(/\/+$/, '')
const STATE_COOKIE_PATH = '/api/auth'

function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim())
  }
  return null
}

/** state 同时写一份 HttpOnly Cookie：只把 state 放 Redis 防不住「攻击者把自己的回调链接发给受害者」 */
function setStateCookie(res: Response, state: string) {
  res.cookie(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.APP_URL.startsWith('https://'),
    maxAge: 10 * 60 * 1000,
    path: STATE_COOKIE_PATH,
  })
}

// 前端靠这个决定显示哪些第三方登录按钮；不占登录限流额度
authRoutes.get('/providers', (_req, res) => {
  res.json({ providers: enabledProviders() })
})

authRoutes.use(authLimiter)

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(1).max(64),
})
const registerVerifySchema = z.object({
  ticket: z.string().regex(/^[a-f0-9]{64}$/),
  code: z.string().regex(/^\d{6}$/, 'code must be 6 digits'),
})
const registerResendSchema = z.object({ ticket: z.string().regex(/^[a-f0-9]{64}$/) })
const loginSchema = z.object({
  identifier: z.string().min(1).optional(),
  email: z.string().optional(),
  password: z.string().min(1),
}).refine((d) => !!(d.identifier || d.email), { message: 'identifier required' })

/** 注册第一步：只发验证码，不建账号 */
authRoutes.post('/register', validate(registerSchema), async (req, res, next) => {
  try {
    res.status(201).json(await authService.startRegistration(req.body))
  } catch (e) { next(e) }
})

/** 注册第二步：验证码通过才建号，并直接登录 */
authRoutes.post('/register/verify', validate(registerVerifySchema), async (req, res, next) => {
  try {
    const out = await authService.verifyRegistration(req.body.ticket, req.body.code, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    })
    await audit(out.user.id, 'auth.register', 'user', out.user.id, req)
    res.json(out)
  } catch (e) { next(e) }
})

authRoutes.post('/register/resend', validate(registerResendSchema), async (req, res, next) => {
  try {
    res.json(await authService.resendRegistrationCode(req.body.ticket))
  } catch (e) { next(e) }
})

authRoutes.post('/login', validate(loginSchema), async (req, res, next) => {
  try {
    const identifier = String(req.body.identifier ?? req.body.email ?? '')
    const out = await authService.login({ identifier, password: req.body.password }, { ip: req.ip, userAgent: req.headers['user-agent'] })
    await audit(out.user.id, 'auth.login', 'user', out.user.id, req)
    res.json(out)
  } catch (e) { next(e) }
})

authRoutes.post('/refresh', async (req, res, next) => {
  try {
    const out = await authService.refresh(String(req.body.refreshToken ?? ''))
    res.json(out)
  } catch (e) { next(e) }
})

authRoutes.post('/logout', async (req, res, next) => {
  try { await authService.logout(String(req.body.refreshToken ?? '')); res.status(204).end() }
  catch (e) { next(e) }
})

authRoutes.post('/forgot-password', async (req, res, next) => {
  try { res.json(await authService.requestPasswordReset(String(req.body.email ?? ''))) }
  catch (e) { next(e) }
})

authRoutes.post('/reset-password', async (req, res, next) => {
  try { res.json(await authService.resetPassword(String(req.body.token ?? ''), String(req.body.password ?? ''))) }
  catch (e) { next(e) }
})

authRoutes.get('/me', requireAuth, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: (req as unknown as AuthedRequest).user.id } })
    res.json(user ? safeUser(user) : null)
  } catch (e) { next(e) }
})

// ==================== OAuth 登录 ====================

for (const provider of OAUTH_PROVIDERS) {
  // 发起授权：302 到 GitHub / Microsoft
  authRoutes.get(`/${provider}`, async (req, res) => {
    try {
      const redirect = typeof req.query.redirect === 'string' ? req.query.redirect : '/'
      const { url, state } = await startOAuthUrl(provider, { redirect })
      setStateCookie(res, state)
      res.redirect(url)
    } catch (e) {
      const code = e instanceof HttpError ? e.code : 'OAUTH_FAILED'
      if (!(e instanceof HttpError)) logger.error(`[oauth] ${provider} start failed`, e)
      res.redirect(`${webBase()}/login?oauth_error=${encodeURIComponent(code)}`)
    }
  })

  // provider 回调：校验 state → 换 token → 登录 / 绑定 → 带一次性 code 回前端
  authRoutes.get(`/${provider}/callback`, async (req, res) => {
    const state = String(req.query.state ?? '')
    // 先看一眼 state 是登录还是绑定，出错时好跳回对应页面（只读，不消费）
    const flow = await peekOAuthFlow(state)
    const fallback = flow === 'bind' ? `${webBase()}/settings` : `${webBase()}/login`

    try {
      // 浏览器绑定：发起授权时种下的 Cookie 必须和回调里的 state 对上
      const cookieState = readCookie(req.headers.cookie, OAUTH_STATE_COOKIE)
      if (!cookieState || cookieState !== state) throw new HttpError(400, 'OAUTH_STATE')
      res.clearCookie(OAUTH_STATE_COOKIE, { path: STATE_COOKIE_PATH })

      const out = await handleOAuthCallback(provider, String(req.query.code ?? ''), state, {
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      })

      if (out.kind === 'bind') {
        await audit(out.userId, 'auth.oauth.bind', 'user', out.userId, req, { provider })
        return res.redirect(`${webBase()}/settings?oauth_bound=${provider}`)
      }

      await audit(out.user.id, 'auth.login.oauth', 'user', out.user.id, req, { provider })
      const loginCode = await createLoginCode(out)
      const params = new URLSearchParams({ code: loginCode })
      if (out.redirect && out.redirect !== '/') params.set('redirect', out.redirect)
      return res.redirect(`${webBase()}/oauth?${params.toString()}`)
    } catch (e) {
      if (e instanceof HttpError) {
        logger.warn(`[oauth] ${provider} callback failed: ${e.code}`)
        return res.redirect(`${fallback}?oauth_error=${encodeURIComponent(e.code)}`)
      }
      logger.error(`[oauth] ${provider} callback error`, e)
      return res.redirect(`${fallback}?oauth_error=OAUTH_FAILED`)
    }
  })
}

// 前端拿一次性 code 换 JWT（code 60 秒、用后即删）
authRoutes.post('/oauth/exchange', async (req, res, next) => {
  try {
    res.json(await exchangeLoginCode(String(req.body?.code ?? '')))
  } catch (e) { next(e) }
})

// ==================== 第三方账号绑定（已登录用户） ====================

authRoutes.get('/oauth/bindings', requireAuth, async (req, res, next) => {
  try {
    res.json(await listBindings((req as unknown as AuthedRequest).user.id))
  } catch (e) { next(e) }
})

authRoutes.post('/oauth/bind/start', requireAuth, async (req, res, next) => {
  try {
    const provider = String(req.body?.provider ?? '')
    if (!isOAuthProviderId(provider)) throw new HttpError(400, 'OAUTH_DISABLED')
    const redirect = typeof req.body?.redirect === 'string' ? req.body.redirect : '/settings'
    const { url, state } = await startOAuthUrl(provider, { redirect, userId: (req as unknown as AuthedRequest).user.id })
    setStateCookie(res, state)
    res.json({ url })
  } catch (e) { next(e) }
})

authRoutes.delete('/oauth/bindings/:provider', requireAuth, async (req, res, next) => {
  try {
    const provider = String(req.params.provider ?? '')
    if (!isOAuthProviderId(provider)) throw new HttpError(400, 'OAUTH_DISABLED')
    const userId = (req as unknown as AuthedRequest).user.id
    await unlinkAccount(userId, provider)
    await audit(userId, 'auth.oauth.unbind', 'user', userId, req, { provider })
    res.status(204).end()
  } catch (e) { next(e) }
})
