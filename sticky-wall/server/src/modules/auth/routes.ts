import { Router } from 'express'
import { z } from 'zod'
import { validate } from '../../middleware/validate'
import { requireAuth, type AuthedRequest } from '../../middleware/auth'
import { authLimiter } from '../../middleware/rateLimit'
import { authService, safeUser } from './service'
import { authorizeUrl, handleOAuthCallback } from './oauth'
import { prisma } from '../../config/prisma'
import { audit } from '../../lib/audit'

export const authRoutes = Router()
authRoutes.use(authLimiter)

const registerSchema = z.object({ email: z.string().email(), password: z.string().min(8), name: z.string().min(1).max(64) })
const loginSchema = z.object({
  identifier: z.string().min(1).optional(),
  email: z.string().optional(),
  password: z.string().min(1),
}).refine((d) => !!(d.identifier || d.email), { message: 'identifier required' })

authRoutes.post('/register', validate(registerSchema), async (req, res, next) => {
  try {
    const out = await authService.register(req.body, { ip: req.ip, userAgent: req.headers['user-agent'] })
    res.status(201).json(out)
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

authRoutes.post('/verify-email', async (req, res, next) => {
  try {
    res.json(await authService.verifyEmail(String(req.body.token ?? ''), { ip: req.ip, userAgent: req.headers['user-agent'] }))
  } catch (e) { next(e) }
})

authRoutes.post('/verification/resend', requireAuth, async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    res.json(await authService.sendVerification(me.id))
  } catch (e) { next(e) }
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

// OAuth
authRoutes.get('/github', (_req, res) => { const { url } = authorizeUrl('github'); res.redirect(url) })
authRoutes.get('/github/callback', async (req, res, next) => {
  try {
    const out = await handleOAuthCallback('github', String(req.query.code ?? ''))
    res.redirect(`${process.env.APP_URL}/oauth?access=${out.access}&refresh=${out.refresh}`)
  } catch (e) { next(e) }
})
authRoutes.get('/microsoft', (_req, res) => { const { url } = authorizeUrl('microsoft'); res.redirect(url) })
authRoutes.get('/microsoft/callback', async (req, res, next) => {
  try {
    const out = await handleOAuthCallback('microsoft', String(req.query.code ?? ''))
    res.redirect(`${process.env.APP_URL}/oauth?access=${out.access}&refresh=${out.refresh}`)
  } catch (e) { next(e) }
})
