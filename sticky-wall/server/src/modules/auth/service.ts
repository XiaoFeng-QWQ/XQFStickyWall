import crypto from 'node:crypto'
import { prisma } from '../../config/prisma'
import { env } from '../../config/env'
import { hashPassword, verifyPassword } from '../../lib/password'
import { signAccess, signRefresh, verifyRefresh } from '../../lib/jwt'
import { HttpError } from '../../lib/httpError'
import { logger } from '../../config/logger'
import { sendMail, mailShell } from '../../lib/mail'
import type { User } from '@prisma/client'

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
const randToken = () => crypto.randomBytes(32).toString('hex')

export function safeUser(u: User) {
  return { id: u.id, name: u.name, email: u.email, avatarUrl: u.avatarUrl, bio: u.bio, role: u.role, emailVerifiedAt: u.emailVerifiedAt }
}

export async function issueTokens(user: User, meta?: { ip?: string; userAgent?: string }) {
  const access = signAccess(user.id, user.role)
  const refresh = signRefresh(user.id)
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: sha256(refresh),
      expiresAt: new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 86400_000),
      ip: meta?.ip,
      userAgent: meta?.userAgent,
    },
  })
  await prisma.user.update({ where: { id: user.id }, data: { lastActiveAt: new Date() } })
  return { access, refresh, user: safeUser(user) }
}

export const authService = {
  async register(input: { email: string; password: string; name: string }, meta: { ip?: string; userAgent?: string }) {
    const email = input.email.toLowerCase()
    if (await prisma.user.findUnique({ where: { email } })) throw new HttpError(409, 'EMAIL_TAKEN')
    const user = await prisma.user.create({
      data: { email, name: input.name, passwordHash: await hashPassword(input.password) },
    })
    await issueVerification(user.id, 'EMAIL_VERIFY')
    return issueTokens(user, meta)
  },

  async login(input: { identifier: string; password: string }, meta: { ip?: string; userAgent?: string }) {
    const id = input.identifier.trim()
    // 邮箱或用户名都认（MySQL 默认排序规则对大小写不敏感）
    const user = await prisma.user.findFirst({
      where: { OR: [{ email: id.toLowerCase() }, { username: id }] },
    })
    if (!user?.passwordHash || !(await verifyPassword(input.password, user.passwordHash)))
      throw new HttpError(401, 'BAD_CREDENTIALS')
    if (user.status === 'BANNED') throw new HttpError(403, 'ACCOUNT_DISABLED')
    return issueTokens(user, meta)
  },

  async refresh(refreshToken: string) {
    let payload
    try { payload = verifyRefresh(refreshToken) } catch { throw new HttpError(401, 'INVALID_REFRESH') }
    const stored = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(refreshToken) } })
    if (!stored || stored.revokedAt || stored.expiresAt < new Date()) throw new HttpError(401, 'INVALID_REFRESH')
    await prisma.refreshToken.update({ where: { id: stored.id }, data: { revokedAt: new Date() } }) // 轮换
    const user = await prisma.user.findUnique({ where: { id: payload.sub } })
    if (!user || user.status !== 'ACTIVE') throw new HttpError(403, 'ACCOUNT_DISABLED')
    return issueTokens(user)
  },

  async logout(refreshToken: string) {
    await prisma.refreshToken.updateMany({ where: { tokenHash: sha256(refreshToken) }, data: { revokedAt: new Date() } })
  },

  async verifyEmail(rawToken: string, meta?: { ip?: string; userAgent?: string }) {
    const tokenHash = sha256(rawToken)
    const token = await prisma.verificationToken.findUnique({ where: { tokenHash } })
    if (!token || token.usedAt || token.expiresAt < new Date()) throw new HttpError(400, 'INVALID_TOKEN')
    await prisma.verificationToken.update({ where: { id: token.id }, data: { usedAt: new Date() } })
    const user = await prisma.user.update({ where: { id: token.userId }, data: { emailVerifiedAt: new Date() } })
    if (user.status !== 'ACTIVE') throw new HttpError(403, 'ACCOUNT_DISABLED')
    // 验证完直接给一套登录凭证：从邮件点进来的人不用再手动登一次
    const tokens = await issueTokens(user, meta)
    return { ok: true, ...tokens }
  },

  /** 重发邮箱验证（已验证过就什么都不做） */
  async sendVerification(userId: string) {
    const user = await prisma.user.findUnique({ where: { id: userId } })
    if (!user || user.emailVerifiedAt) return { ok: true }
    await issueVerification(userId, 'EMAIL_VERIFY')
    return { ok: true }
  },

  async requestPasswordReset(email: string) {
    const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } })
    if (!user) return { ok: true } // 不泄露账号是否存在
    await issueVerification(user.id, 'PASSWORD_RESET')
    return { ok: true }
  },

  async resetPassword(rawToken: string, password: string) {
    const tokenHash = sha256(rawToken)
    const token = await prisma.verificationToken.findUnique({ where: { tokenHash } })
    if (!token || token.usedAt || token.expiresAt < new Date()) throw new HttpError(400, 'INVALID_TOKEN')
    await prisma.verificationToken.update({ where: { id: token.id }, data: { usedAt: new Date() } })
    await prisma.user.update({ where: { id: token.userId }, data: { passwordHash: await hashPassword(password) } })
    await prisma.refreshToken.updateMany({ where: { userId: token.userId, revokedAt: null }, data: { revokedAt: new Date() } })
    return { ok: true }
  },
}

async function issueVerification(userId: string, type: 'EMAIL_VERIFY' | 'PASSWORD_RESET') {
  const raw = randToken()
  await prisma.verificationToken.create({
    data: { userId, type, tokenHash: sha256(raw), expiresAt: new Date(Date.now() + 24 * 3600_000) },
  })
  // 没配 SMTP 时靠日志联调
  logger.info(`[dev] ${type} token for ${userId}: ${raw}`)

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true } })
  if (!user) return

  if (type === 'EMAIL_VERIFY') {
    const url = `${env.APP_URL}/verify?token=${raw}`
    await sendMail({
      to: user.email,
      subject: '验证一下邮箱 · XQFStickyWall',
      text: `${user.name}，点开这个链接验证邮箱（24 小时内有效）：${url}`,
      html: mailShell('验证一下邮箱', `
        <p style="margin:0 0 14px;font-size:14px;line-height:1.7">${user.name}，点下面的按钮验证邮箱，24 小时内有效。</p>
        <p style="margin:0 0 16px"><a href="${url}" style="display:inline-block;padding:9px 18px;background:#e8cf8f;color:#4a4a4a;border:2px solid #3f3a33;border-radius:255px 15px 225px 15px/15px 225px 15px 255px;text-decoration:none">验证邮箱</a></p>
        <p style="margin:0;font-size:12px;color:#6c6862">链接打不开就复制这段：<br>${url}</p>`),
    })
  } else {
    const url = `${env.APP_URL}/reset?token=${raw}`
    await sendMail({
      to: user.email,
      subject: '重置密码 · XQFStickyWall',
      text: `${user.name}，有人（希望是你）要给这个账号重设密码，24 小时内有效：${url}。不是你点的就忽略这封邮件。`,
      html: mailShell('重置密码', `
        <p style="margin:0 0 14px;font-size:14px;line-height:1.7">有人（希望是你）要给这个账号重设密码，24 小时内有效。不是你点的就忽略这封邮件。</p>
        <p style="margin:0 0 16px"><a href="${url}" style="display:inline-block;padding:9px 18px;background:#e8cf8f;color:#4a4a4a;border:2px solid #3f3a33;border-radius:255px 15px 225px 15px/15px 225px 15px 255px;text-decoration:none">设置新密码</a></p>
        <p style="margin:0;font-size:12px;color:#6c6862">链接打不开就复制这段：<br>${url}</p>`),
    })
  }
}
