import { Router } from 'express'
import { z } from 'zod'
import { validate } from '../../middleware/validate'
import { requireAuth, type AuthedRequest } from '../../middleware/auth'
import { prisma } from '../../config/prisma'

export const reportRoutes = Router()
reportRoutes.use(requireAuth)

const reportSchema = z.object({
  targetType: z.enum(['NOTE', 'CANVAS', 'USER']),
  targetId: z.string().min(1).max(64),
  reason: z.string().min(1).max(255),
  detail: z.string().max(1000).optional(),
})

reportRoutes.post('/', validate(reportSchema), async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const report = await prisma.report.create({
      data: { targetType: req.body.targetType, targetId: req.body.targetId, reporterId: me.id, reason: req.body.reason, detail: req.body.detail },
    })
    res.status(201).json(report)
  } catch (e) { next(e) }
})

reportRoutes.get('/mine', async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const items = await prisma.report.findMany({ where: { reporterId: me.id }, orderBy: { createdAt: 'desc' } })
    res.json({ items })
  } catch (e) { next(e) }
})
