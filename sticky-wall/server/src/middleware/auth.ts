import type { Request, Response, NextFunction } from 'express'
import { verifyAccess } from '../lib/jwt'
import { prisma } from '../config/prisma'

export interface AuthedRequest extends Request {
  user: { id: string; role: string }
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization
  if (!header?.startsWith('Bearer ')) return res.status(401).json({ code: 'UNAUTHENTICATED' })
  try {
    const payload = verifyAccess(header.slice(7))
    const user = await prisma.user.findUnique({ where: { id: payload.sub } })
    if (!user || user.status !== 'ACTIVE') return res.status(401).json({ code: 'ACCOUNT_DISABLED' })
    ;(req as unknown as AuthedRequest).user = { id: user.id, role: user.role }
    next()
  } catch {
    return res.status(401).json({ code: 'TOKEN_EXPIRED' })
  }
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization
  if (header?.startsWith('Bearer ')) {
    try {
      const payload = verifyAccess(header.slice(7))
      ;(req as unknown as AuthedRequest).user = { id: payload.sub, role: payload.role }
    } catch { /* ignore */ }
  }
  next()
}
