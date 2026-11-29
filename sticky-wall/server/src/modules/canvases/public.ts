import { Router } from 'express'
import { prisma } from '../../config/prisma'

/** 无需登录的公开入口：给未注册访客找到内置公共墙 */
export const publicRoutes = Router()

publicRoutes.get('/canvas', async (_req, res, next) => {
  try {
    const setting = await prisma.systemSetting.findUnique({ where: { key: 'public_canvas_id' } })
    const configuredId = (setting?.value as { canvasId?: string } | null)?.canvasId

    let canvas = configuredId
      ? await prisma.canvas.findUnique({ where: { id: configuredId } })
      : null
    if (!canvas || canvas.deletedAt || canvas.visibility !== 'PUBLIC') {
      canvas = await prisma.canvas.findFirst({
        where: { visibility: 'PUBLIC', deletedAt: null },
        orderBy: { createdAt: 'asc' },
      })
    }
    if (!canvas) return res.status(404).json({ code: 'NO_PUBLIC_CANVAS' })

    const [noteCount, owner] = await Promise.all([
      prisma.stickyNote.count({ where: { canvasId: canvas.id, status: 'NORMAL' } }),
      prisma.user.findUnique({ where: { id: canvas.ownerId }, select: { name: true } }),
    ])
    res.json({
      id: canvas.id,
      name: canvas.name,
      description: canvas.description,
      ownerName: owner?.name ?? '',
      noteCount,
    })
  } catch (e) { next(e) }
})
