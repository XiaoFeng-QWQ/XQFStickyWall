import type { Request, Response, NextFunction } from 'express'
import { ZodError } from 'zod'
import { HttpError } from '../lib/httpError'
import { logger } from '../config/logger'

export function notFound(_req: Request, res: Response) {
  res.status(404).json({ code: 'NOT_FOUND' })
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) return res.status(err.status).json({ code: err.code, message: err.message, ...(err.details ?? {}) })
  if (err instanceof ZodError) return res.status(400).json({ code: 'VALIDATION', details: err.flatten() })
  logger.error('unhandled', err)
  res.status(500).json({ code: 'INTERNAL' })
}
