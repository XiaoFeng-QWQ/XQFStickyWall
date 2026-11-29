import type { Request, Response, NextFunction } from 'express'
import type { AuthedRequest } from './auth'

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if ((req as unknown as AuthedRequest).user?.role !== 'ADMIN')
    return res.status(403).json({ code: 'FORBIDDEN_ADMIN' })
  next()
}
