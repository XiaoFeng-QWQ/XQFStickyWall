import jwt from 'jsonwebtoken'
import crypto from 'node:crypto'
import { env } from '../config/env'

export function signAccess(userId: string, role: string) {
  return jwt.sign({ sub: userId, role }, env.JWT_ACCESS_SECRET, { expiresIn: env.JWT_ACCESS_TTL as any })
}

export function signRefresh(userId: string) {
  // jti 保证同一秒内签发的 refresh token 也不会重复（tokenHash 有唯一约束）
  return jwt.sign({ sub: userId, jti: crypto.randomUUID() }, env.JWT_REFRESH_SECRET, { expiresIn: `${env.JWT_REFRESH_TTL_DAYS}d` })
}

export function verifyAccess(token: string) {
  return jwt.verify(token, env.JWT_ACCESS_SECRET) as { sub: string; role: string }
}

export function verifyRefresh(token: string) {
  return jwt.verify(token, env.JWT_REFRESH_SECRET) as { sub: string }
}
