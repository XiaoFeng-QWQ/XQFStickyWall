import { Router } from 'express'
import { z } from 'zod'
import { validate } from '../../middleware/validate'
import { requireAuth, type AuthedRequest } from '../../middleware/auth'
import { prisma } from '../../config/prisma'
import { safeUser } from '../auth/service'
import { hashPassword, verifyPassword } from '../../lib/password'
import crypto from 'node:crypto'

export const userRoutes = Router()
userRoutes.use(requireAuth)

const updateSchema = z.object({
  name: z.string().min(1).max(64).optional(),
  avatarUrl: z.string().max(512).nullable().optional(),
  bio: z.string().max(512).nullable().optional(),
})

userRoutes.patch('/me', validate(updateSchema), async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const data: any = {}
    if (req.body.name !== undefined) data.name = req.body.name
    if (req.body.avatarUrl !== undefined) data.avatarUrl = req.body.avatarUrl
    if (req.body.bio !== undefined) data.bio = req.body.bio
    const user = await prisma.user.update({ where: { id: me.id }, data })
    res.json(safeUser(user))
  } catch (e) { next(e) }
})

const passwordSchema = z.object({
  oldPassword: z.string().min(1),
  newPassword: z.string().min(8).max(128),
  refreshToken: z.string().optional(),
})

/** 改密码：校验旧密码 → 写新密码 → 吊销其它设备的 refresh token（保留当前这台） */
userRoutes.post('/me/password', validate(passwordSchema), async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const user = await prisma.user.findUnique({ where: { id: me.id } })
    if (!user?.passwordHash || !(await verifyPassword(req.body.oldPassword, user.passwordHash))) {
      return res.status(400).json({ code: 'BAD_OLD_PASSWORD' })
    }
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(req.body.newPassword) } })
    const keep = req.body.refreshToken
      ? crypto.createHash('sha256').update(req.body.refreshToken).digest('hex')
      : null
    await prisma.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null, ...(keep ? { tokenHash: { not: keep } } : {}) },
      data: { revokedAt: new Date() },
    })
    res.json({ ok: true })
  } catch (e) { next(e) }
})

userRoutes.get('/me/canvases', async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const memberships = await prisma.canvasMember.findMany({
      where: { userId: me.id },
      include: { canvas: true },
    })
    res.json(memberships.map((m) => ({ ...m.canvas, myRole: m.role })))
  } catch (e) { next(e) }
})
