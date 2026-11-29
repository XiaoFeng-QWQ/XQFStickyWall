import crypto from 'node:crypto'
import { prisma } from '../../config/prisma'
import { env } from '../../config/env'
import { hashPassword, verifyPassword } from '../../lib/password'
import { signAccess, signRefresh, verifyRefresh } from '../../lib/jwt'
import { HttpError } from '../../lib/httpError'
import { logger } from '../../config/logger'
import { mailEnabled, sendMail, mailShell } from '../../lib/mail'
import type { User } from '@prisma/client'

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
const randToken = () => crypto.randomBytes(32).toString('hex')

const CODE_TTL_MS = env.EMAIL_CODE_TTL_MINUTES * 60_000
const CODE_RESEND_MS = env.EMAIL_CODE_RESEND_SECONDS * 1000
const CODE_MAX_ATTEMPTS = env.EMAIL_CODE_MAX_ATTEMPTS

/** 6 位数字验证码：库里只存 HMAC，不存明文 */
function newEmailCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
}

/** 验证码哈希绑上注册票据、验证码、发码时间：库被拖走也没法离线枚举 6 位数字 */
function codeHash(ticketHash: string, code: string, issuedAt: number) {
  return crypto
    .createHmac('sha256', `register:${env.JWT_ACCESS_SECRET}`)
    .update(`${ticketHash}:${code}:${issuedAt}`)
    .digest('hex')
}

function isUniqueViolation(e: unknown) {
  return typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2002'
}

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

function secondsLeft(untilMs: number) {
  return Math.max(1, Math.ceil((untilMs - Date.now()) / 1000))
}

/** 没配 SMTP 时把验证码打日志，本地联调可以直接抄；配了 SMTP 就不落日志 */
async function sendRegistrationCode(email: string, name: string, code: string) {
  if (!mailEnabled) logger.info(`[dev] REGISTER code for ${email}: ${code}`)
  const minutes = env.EMAIL_CODE_TTL_MINUTES
  await sendMail({
    to: email,
    subject: '验证一下邮箱 · XQFStickyWall',
    text: `${name}，你的注册验证码是 ${code}，${minutes} 分钟内有效。把它填进验证页面就会创建账号。不是你操作的请忽略这封邮件。`,
    html: mailShell('验证一下邮箱', `
      <p style="margin:0 0 14px;font-size:14px;line-height:1.7">${name}，把下面的验证码填进验证页面，${minutes} 分钟内有效。</p>
      <p style="margin:0 0 16px;font-size:32px;font-weight:700;letter-spacing:9px;color:#3f3a33">${code}</p>
      <p style="margin:0;font-size:12px;color:#6c6862">验证通过后才会创建账号；不是你操作的就忽略这封邮件。</p>`),
  })
}

/** 找回密码仍用一次性链接（和注册验证码不是一套东西） */
async function issuePasswordReset(userId: string) {
  const raw = randToken()
  await prisma.verificationToken.create({
    data: { userId, type: 'PASSWORD_RESET', tokenHash: sha256(raw), expiresAt: new Date(Date.now() + 24 * 3600_000) },
  })
  if (!mailEnabled) logger.info(`[dev] PASSWORD_RESET token for ${userId}: ${raw}`)

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true } })
  if (!user) return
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

export const authService = {
  /**
   * 注册第一步：只写一条待验证记录并发验证码，不建 User。
   * 返回的 ticket 由浏览器保存在 sessionStorage，后续验证 / 重发都靠它。
   */
  async startRegistration(input: { email: string; password: string; name: string }) {
    const email = input.email.trim().toLowerCase()
    if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) {
      throw new HttpError(409, 'EMAIL_TAKEN')
    }

    // 顺手清掉过期的待注册记录，表不会越积越大
    await prisma.pendingRegistration.deleteMany({ where: { expiresAt: { lt: new Date() } } })

    // 同一邮箱 60 秒内只发一封，防止被当成邮件炮台
    const recent = await prisma.pendingRegistration.findFirst({
      where: { email, lastSentAt: { gt: new Date(Date.now() - CODE_RESEND_MS) } },
      orderBy: { lastSentAt: 'desc' },
      select: { lastSentAt: true },
    })
    if (recent) {
      throw new HttpError(429, 'CODE_SENT_RECENTLY', undefined, {
        retryAfter: secondsLeft(recent.lastSentAt.getTime() + CODE_RESEND_MS),
      })
    }

    const ticket = crypto.randomBytes(32).toString('hex')
    const ticketHash = sha256(ticket)
    const issuedAt = Date.now()
    const code = newEmailCode()
    const name = input.name.trim()

    await prisma.pendingRegistration.create({
      data: {
        ticketHash,
        email,
        name,
        passwordHash: await hashPassword(input.password),
        codeHash: codeHash(ticketHash, code, issuedAt),
        expiresAt: new Date(issuedAt + CODE_TTL_MS),
        lastSentAt: new Date(issuedAt),
      },
    })
    await sendRegistrationCode(email, name, code)

    return { ok: true as const, ticket, email, retryAfter: Math.ceil(CODE_RESEND_MS / 1000) }
  },

  /** 注册第二步：验证码通过后才创建 User（创建即已验证），直接返回登录凭证 */
  async verifyRegistration(ticket: string, code: string, meta?: { ip?: string; userAgent?: string }) {
    const ticketHash = sha256(ticket)
    const pending = await prisma.pendingRegistration.findUnique({ where: { ticketHash } })
    if (!pending) throw new HttpError(400, 'CODE_EXPIRED')

    const now = Date.now()
    if (pending.expiresAt.getTime() <= now) {
      await prisma.pendingRegistration.delete({ where: { id: pending.id } }).catch(() => {})
      throw new HttpError(400, 'CODE_EXPIRED')
    }
    if (pending.attempts >= CODE_MAX_ATTEMPTS) throw new HttpError(400, 'CODE_LOCKED')

    const expected = Buffer.from(pending.codeHash, 'hex')
    const actual = Buffer.from(codeHash(ticketHash, code, pending.lastSentAt.getTime()), 'hex')
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
      const attempts = pending.attempts + 1
      await prisma.pendingRegistration.update({ where: { id: pending.id }, data: { attempts } })
      const locked = attempts >= CODE_MAX_ATTEMPTS
      throw new HttpError(400, locked ? 'CODE_LOCKED' : 'INVALID_CODE', locked ? 'too many attempts' : 'wrong code')
    }

    let user: User
    try {
      // 先删待注册记录再建号：同一个 ticket 并发提交时只有一次能成功
      user = await prisma.$transaction(async (tx) => {
        const claimed = await tx.pendingRegistration.deleteMany({ where: { id: pending.id, ticketHash } })
        if (!claimed.count) throw new HttpError(400, 'CODE_EXPIRED')
        return tx.user.create({
          data: {
            email: pending.email,
            name: pending.name,
            passwordHash: pending.passwordHash,
            emailVerifiedAt: new Date(now),
          },
        })
      })
    } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError(409, 'EMAIL_TAKEN')
      throw e
    }

    return { ok: true as const, ...(await issueTokens(user, meta)) }
  },

  /** 重发验证码：旧的作废、attempts 归零、有效期重新开始 */
  async resendRegistrationCode(ticket: string) {
    const ticketHash = sha256(ticket)
    const pending = await prisma.pendingRegistration.findUnique({ where: { ticketHash } })
    if (!pending) throw new HttpError(400, 'CODE_EXPIRED')

    const now = Date.now()
    if (pending.expiresAt.getTime() <= now) {
      await prisma.pendingRegistration.delete({ where: { id: pending.id } }).catch(() => {})
      throw new HttpError(400, 'CODE_EXPIRED')
    }
    if (pending.lastSentAt.getTime() + CODE_RESEND_MS > now) {
      throw new HttpError(429, 'CODE_SENT_RECENTLY', undefined, {
        retryAfter: secondsLeft(pending.lastSentAt.getTime() + CODE_RESEND_MS),
      })
    }

    const code = newEmailCode()
    const issuedAt = now
    await prisma.pendingRegistration.update({
      where: { id: pending.id },
      data: {
        codeHash: codeHash(ticketHash, code, issuedAt),
        attempts: 0,
        lastSentAt: new Date(issuedAt),
        expiresAt: new Date(issuedAt + CODE_TTL_MS),
      },
    })
    await sendRegistrationCode(pending.email, pending.name, code)
    return { ok: true as const, retryAfter: Math.ceil(CODE_RESEND_MS / 1000) }
  },

  async login(input: { identifier: string; password: string }, meta?: { ip?: string; userAgent?: string }) {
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

  async requestPasswordReset(email: string) {
    const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } })
    if (!user) return { ok: true } // 不泄露账号是否存在
    await issuePasswordReset(user.id)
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
