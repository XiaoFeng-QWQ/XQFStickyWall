import type { Request } from 'express'
import { prisma } from '../config/prisma'
import { logger } from '../config/logger'

export async function audit(
  actorId: string | null,
  action: string,
  targetType?: string,
  targetId?: string,
  req?: Request,
  meta?: unknown,
) {
  try {
    await prisma.auditLog.create({
      data: {
        actorId,
        action,
        targetType,
        targetId,
        ip: req?.ip,
        userAgent: req?.headers['user-agent']?.slice(0, 255),
        meta: meta === undefined ? undefined : (meta as any),
      },
    })
  } catch (e) {
    logger.error('audit write failed', e)
  }
}
