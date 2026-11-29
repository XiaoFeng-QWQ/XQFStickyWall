import { Router } from 'express'
import { z } from 'zod'
import { validate } from '../../middleware/validate'
import { requireAuth, type AuthedRequest } from '../../middleware/auth'
import { prisma } from '../../config/prisma'
import { assertCanvasRole, canEdit, CanvasAccessError } from '../canvases/guard'

export const noteRoutes = Router()
noteRoutes.use(requireAuth)

const createSchema = z.object({
  canvasId: z.string().min(1),
  x: z.number(), y: z.number(),
  color: z.string().max(16).optional(),
  content: z.string().max(4000).optional(),
  kind: z.string().max(16).optional(),
})

noteRoutes.post('/', validate(createSchema), async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const role = await assertCanvasRole(req.body.canvasId, me.id)
    if (!canEdit(role)) return res.status(403).json({ code: 'FORBIDDEN_VIEWER' })
    const max = await prisma.stickyNote.aggregate({ where: { canvasId: req.body.canvasId, status: 'NORMAL' }, _max: { zIndex: true } })
    const note = await prisma.stickyNote.create({
      data: { canvasId: req.body.canvasId, authorId: me.id, x: req.body.x, y: req.body.y, color: req.body.color, content: req.body.content, kind: req.body.kind ?? 'TEXT', zIndex: (max._max.zIndex ?? 0) + 1 },
    })
    res.status(201).json(note)
  } catch (e) {
    if (e instanceof CanvasAccessError) return res.status(e.code === 'FORBIDDEN' ? 403 : 404).json({ code: e.code })
    next(e)
  }
})

noteRoutes.delete('/:id', async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const note = await prisma.stickyNote.findUnique({ where: { id: req.params.id } })
    if (!note) return res.status(404).json({ code: 'NOT_FOUND' })
    const role = await assertCanvasRole(note.canvasId, me.id)
    const allowed = canEdit(role) && (role === 'OWNER' || note.authorId === me.id)
    if (!allowed) return res.status(403).json({ code: 'FORBIDDEN_NOT_AUTHOR' })
    await prisma.stickyNote.update({ where: { id: note.id }, data: { status: 'DELETED', deletedAt: new Date() } })
    res.status(204).end()
  } catch (e) { next(e) }
})
