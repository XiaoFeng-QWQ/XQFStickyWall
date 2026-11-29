import { Router } from 'express'
import { requireAuth, type AuthedRequest } from '../../middleware/auth'
import { requireAdmin } from '../../middleware/requireAdmin'
import { prisma } from '../../config/prisma'
import { countOnlineUsers } from '../realtime/io'
import { audit } from '../../lib/audit'
import { HttpError } from '../../lib/httpError'

export const adminRoutes = Router()
adminRoutes.use(requireAuth, requireAdmin)

adminRoutes.get('/stats', async (_req, res, next) => {
  try {
    const [users, canvases, notes, reports] = await Promise.all([
      prisma.user.count(),
      prisma.canvas.count({ where: { deletedAt: null } }),
      prisma.stickyNote.count({ where: { status: 'NORMAL' } }),
      prisma.report.count({ where: { status: 'PENDING' } }),
    ])
    const byDay = await prisma.$queryRaw`SELECT DATE_FORMAT(createdAt, '%Y-%m-%d') d, COUNT(*) c FROM StickyNote WHERE createdAt > DATE_SUB(NOW(), INTERVAL 7 DAY) GROUP BY d ORDER BY d`
    res.json({ users, canvases, notes, reports, online: countOnlineUsers(), notesByDay: (byDay as any[]).map((r) => ({ d: r.d, c: Number(r.c) })) })
  } catch (e) { next(e) }
})

adminRoutes.get('/users', async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1)
    const size = Math.min(100, Number(req.query.size) || 20)
    const where: any = {}
    if (req.query.q) where.OR = [{ email: { contains: String(req.query.q) } }, { name: { contains: String(req.query.q) } }]
    if (req.query.status) where.status = req.query.status
    const [items, total] = await Promise.all([
      prisma.user.findMany({ where, skip: (page - 1) * size, take: size, orderBy: { createdAt: 'desc' },
        select: { id: true, email: true, name: true, role: true, status: true, emailVerifiedAt: true, createdAt: true,
          _count: { select: { notes: true, ownedCanvases: true } } } }),
      prisma.user.count({ where }),
    ])
    res.json({ items, total, page, size })
  } catch (e) { next(e) }
})

adminRoutes.patch('/users/:id/ban', async (req, res, next) => {
  try {
    const actor = (req as unknown as AuthedRequest).user
    if (req.params.id === actor.id) throw new HttpError(400, 'CANNOT_BAN_SELF', '不能封禁自己的账号')
    const ban = !!req.body.ban
    const user = await prisma.user.update({ where: { id: req.params.id }, data: { status: ban ? 'BANNED' : 'ACTIVE' } })
    if (ban) await prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } })
    await audit(actor.id, ban ? 'user.ban' : 'user.unban', 'user', user.id, req)
    res.json(user)
  } catch (e) { next(e) }
})

adminRoutes.patch('/users/:id/role', async (req, res, next) => {
  try {
    const actor = (req as unknown as AuthedRequest).user
    if (req.params.id === actor.id) throw new HttpError(400, 'CANNOT_CHANGE_OWN_ROLE', '不能修改自己的角色')
    const role = String(req.body.role)
    if (role !== 'ADMIN' && role !== 'USER') throw new HttpError(400, 'INVALID_ROLE', '角色只能是 ADMIN 或 USER')
    const user = await prisma.user.update({ where: { id: req.params.id }, data: { role } })
    await audit(actor.id, 'user.set_role', 'user', user.id, req, { role: user.role })
    res.json(user)
  } catch (e) { next(e) }
})

adminRoutes.get('/canvases', async (req, res, next) => {
  try {
    const where: any = { deletedAt: null }
    if (req.query.q) where.name = { contains: String(req.query.q) }
    if (req.query.visibility) where.visibility = req.query.visibility
    const items = await prisma.canvas.findMany({ where, orderBy: { updatedAt: 'desc' }, take: 100,
      include: { owner: { select: { id: true, name: true, email: true } }, _count: { select: { notes: true, members: true } } } })
    res.json({ items })
  } catch (e) { next(e) }
})

adminRoutes.patch('/canvases/:id/visibility', async (req, res, next) => {
  try {
    const c = await prisma.canvas.update({ where: { id: req.params.id }, data: { visibility: req.body.visibility } })
    await audit((req as unknown as AuthedRequest).user.id, 'canvas.admin_set_visibility', 'canvas', c.id, req, { visibility: c.visibility })
    res.json(c)
  } catch (e) { next(e) }
})

adminRoutes.delete('/canvases/:id', async (req, res, next) => {
  try {
    await prisma.canvas.update({ where: { id: req.params.id }, data: { deletedAt: new Date() } })
    await audit((req as unknown as AuthedRequest).user.id, 'canvas.admin_delete', 'canvas', req.params.id, req)
    res.status(204).end()
  } catch (e) { next(e) }
})

adminRoutes.get('/notes', async (req, res, next) => {
  try {
    const items = await prisma.stickyNote.findMany({ where: { status: 'NORMAL' }, orderBy: { updatedAt: 'desc' }, take: 100,
      include: { canvas: { select: { id: true, name: true } }, author: { select: { id: true, name: true } } } })
    res.json({ items })
  } catch (e) { next(e) }
})

adminRoutes.delete('/notes/:id', async (req, res, next) => {
  try {
    await prisma.stickyNote.update({ where: { id: req.params.id }, data: { status: 'DELETED', deletedAt: new Date() } })
    await audit((req as unknown as AuthedRequest).user.id, 'note.admin_delete', 'note', req.params.id, req)
    res.status(204).end()
  } catch (e) { next(e) }
})

adminRoutes.get('/reports', async (req, res, next) => {
  try {
    const where: any = req.query.status ? { status: req.query.status } : {}
    const items = await prisma.report.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200,
      include: { reporter: { select: { id: true, name: true } }, handledBy: { select: { id: true, name: true } } } })
    res.json({ items })
  } catch (e) { next(e) }
})

adminRoutes.patch('/reports/:id', async (req, res, next) => {
  try {
    const r = await prisma.report.update({ where: { id: req.params.id },
      data: { status: req.body.status, handledById: (req as unknown as AuthedRequest).user.id, handledAt: new Date() } })
    await audit((req as unknown as AuthedRequest).user.id, 'report.handle', 'report', r.id, req, { status: r.status })
    res.json(r)
  } catch (e) { next(e) }
})

adminRoutes.get('/settings', async (_req, res, next) => {
  try {
    const rows = await prisma.systemSetting.findMany()
    res.json(Object.fromEntries(rows.map((r) => [r.key, r.value])))
  } catch (e) { next(e) }
})

adminRoutes.put('/settings/:key', async (req, res, next) => {
  try {
    const s = await prisma.systemSetting.upsert({
      where: { key: req.params.key },
      create: { key: req.params.key, value: req.body.value, updatedById: (req as unknown as AuthedRequest).user.id },
      update: { value: req.body.value, updatedById: (req as unknown as AuthedRequest).user.id },
    })
    await audit((req as unknown as AuthedRequest).user.id, 'settings.update', 'setting', s.key, req)
    res.json(s)
  } catch (e) { next(e) }
})

adminRoutes.get('/audit', async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1)
    const where: any = {}
    if (req.query.action) where.action = req.query.action
    if (req.query.actorId) where.actorId = req.query.actorId
    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({ where, skip: (page - 1) * 50, take: 50, orderBy: { createdAt: 'desc' },
        include: { actor: { select: { id: true, name: true } } } }),
      prisma.auditLog.count({ where }),
    ])
    res.json({ items, total, page })
  } catch (e) { next(e) }
})
