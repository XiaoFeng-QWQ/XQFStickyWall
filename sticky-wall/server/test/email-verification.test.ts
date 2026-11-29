import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import crypto from 'node:crypto'
import { app } from '../src/app'
import { prisma } from '../src/config/prisma'
import { redis } from '../src/config/redis'

/**
 * 注册流程回归测试：
 * 1. POST /auth/register 只建 PendingRegistration 并发送 6 位验证码，不建 User；
 * 2. 验证码通过后 POST /auth/register/verify 才建号（创建即已验证）并返回登录凭证；
 * 3. 输错 5 次作废；重发要过 60 秒冷却，并重置 attempts；
 * 4. 邮箱已被注册时不能开始注册。
 *
 * 没配 SMTP 时代码只打日志，这里监听 console.log 把码捞出来。
 */

const uid = () => crypto.randomUUID().replace(/-/g, '').slice(0, 8)

type CodeHit = { email: string; code: string }
const codeHits: CodeHit[] = []
const realLog = console.log

const state = {
  server: undefined as http.Server | undefined,
  base: '',
  userIds: [] as string[],
  canvasIds: [] as string[],
  emails: [] as string[],
}

function codeFor(email: string) {
  const hit = [...codeHits].reverse().find((c) => c.email === email.toLowerCase())
  assert.ok(hit, `没从日志里拿到 ${email} 的验证码`)
  return hit!.code
}

async function rest(path: string, init: { method?: string; body?: unknown; token?: string } = {}) {
  const res = await fetch(`${state.base}/api${path}`, {
    method: init.method ?? 'GET',
    headers: {
      'content-type': 'application/json',
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
  const body = await res.json().catch(() => null)
  return { status: res.status, body }
}

const startRegister = (email: string, name = '注册测试') =>
  rest('/auth/register', { method: 'POST', body: { email, password: 'Passw0rd!', name } })

before(async () => {
  console.log = (...args: unknown[]) => {
    const line = args.map((a) => (typeof a === 'string' ? a : String(a))).join(' ')
    const m = line.match(/REGISTER code for ([^\s:]+): (\d{6})/)
    if (m) codeHits.push({ email: m[1].toLowerCase(), code: m[2] })
    realLog(...args)
  }

  state.server = http.createServer(app)
  await new Promise<void>((r) => state.server!.listen(0, '127.0.0.1', () => r()))
  state.base = `http://127.0.0.1:${(state.server!.address() as AddressInfo).port}`
})

after(async () => {
  console.log = realLog
  await new Promise<void>((r) => state.server?.close(() => r()) ?? r())
  state.server?.closeAllConnections()

  await prisma.pendingRegistration.deleteMany({ where: { email: { in: state.emails } } })
  await prisma.noteDrawingPath.deleteMany({ where: { note: { canvasId: { in: state.canvasIds } } } })
  await prisma.stickyNote.deleteMany({ where: { canvasId: { in: state.canvasIds } } })
  await prisma.canvas.deleteMany({ where: { id: { in: state.canvasIds } } })
  await prisma.refreshToken.deleteMany({ where: { userId: { in: state.userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: state.userIds } } })
  await prisma.$disconnect()
  await redis.quit()
})

test('先发码不建号，验证通过才建号并直接登录', async () => {
  const email = `t_reg_flow_${uid()}@example.com`
  state.emails.push(email)

  const start = await startRegister(email, '验证流程')
  assert.equal(start.status, 201, JSON.stringify(start.body))
  assert.match(start.body.ticket, /^[a-f0-9]{64}$/)
  assert.equal(start.body.access, undefined, '开始注册不应返回登录凭证')

  // 关键：验证前没有 User，只有待注册记录
  assert.equal(await prisma.user.findUnique({ where: { email } }), null)
  const pending = await prisma.pendingRegistration.findFirst({ where: { email } })
  assert.ok(pending, '应该写入 PendingRegistration')
  assert.equal(pending!.attempts, 0)

  const code = codeFor(email)
  assert.match(code, /^\d{6}$/)

  // 错码不建号
  const wrong = code === '000000' ? '111111' : '000000'
  const bad = await rest('/auth/register/verify', { method: 'POST', body: { ticket: start.body.ticket, code: wrong } })
  assert.equal(bad.status, 400)
  assert.equal(bad.body.code, 'INVALID_CODE')
  assert.equal(await prisma.user.findUnique({ where: { email } }), null)

  // 正确验证码 → 建号 + 直接给登录凭证
  const ok = await rest('/auth/register/verify', { method: 'POST', body: { ticket: start.body.ticket, code } })
  assert.equal(ok.status, 200, JSON.stringify(ok.body))
  assert.ok(ok.body.access)
  assert.ok(ok.body.user.emailVerifiedAt, '建号时就应该标记邮箱已验证')
  state.userIds.push(ok.body.user.id)

  // 待注册记录已消费
  assert.equal(await prisma.pendingRegistration.findFirst({ where: { email } }), null)

  // 新账号没有任何拦截：直接能建墙
  const canvas = await rest('/canvases', { method: 'POST', token: ok.body.access, body: { name: `注册后建的墙 ${uid()}` } })
  assert.equal(canvas.status, 201, JSON.stringify(canvas.body))
  state.canvasIds.push(canvas.body.id)

  // 同一个 ticket 不能复用
  const reuse = await rest('/auth/register/verify', { method: 'POST', body: { ticket: start.body.ticket, code } })
  assert.equal(reuse.status, 400)
  assert.equal(reuse.body.code, 'CODE_EXPIRED')

  // 邮箱已经注册，不能再开始注册
  const again = await startRegister(email, '再来一次')
  assert.equal(again.status, 409)
  assert.equal(again.body.code, 'EMAIL_TAKEN')
})

test('同邮箱 60 秒冷却，重发验证码也受限', async () => {
  const email = `t_reg_cooldown_${uid()}@example.com`
  state.emails.push(email)

  const first = await startRegister(email)
  assert.equal(first.status, 201, JSON.stringify(first.body))

  const second = await startRegister(email)
  assert.equal(second.status, 429)
  assert.equal(second.body.code, 'CODE_SENT_RECENTLY')
  assert.ok(second.body.retryAfter >= 1, '应该返回 retryAfter 秒数')

  const resend = await rest('/auth/register/resend', { method: 'POST', body: { ticket: first.body.ticket } })
  assert.equal(resend.status, 429)
  assert.equal(resend.body.code, 'CODE_SENT_RECENTLY')
  assert.ok(resend.body.retryAfter >= 1)

  const bogus = await rest('/auth/register/resend', { method: 'POST', body: { ticket: 'a'.repeat(64) } })
  assert.equal(bogus.status, 400)
  assert.equal(bogus.body.code, 'CODE_EXPIRED')
})

test('输错 5 次作废；冷却后重发可以恢复并完成注册', async () => {
  const email = `t_reg_lock_${uid()}@example.com`
  state.emails.push(email)

  const start = await startRegister(email)
  assert.equal(start.status, 201, JSON.stringify(start.body))
  const code = codeFor(email)
  const wrong = code === '123456' ? '654321' : '123456'

  for (let i = 0; i < 4; i++) {
    const r = await rest('/auth/register/verify', { method: 'POST', body: { ticket: start.body.ticket, code: wrong } })
    assert.equal(r.status, 400)
    assert.equal(r.body.code, 'INVALID_CODE')
  }
  const fifth = await rest('/auth/register/verify', { method: 'POST', body: { ticket: start.body.ticket, code: wrong } })
  assert.equal(fifth.status, 400)
  assert.equal(fifth.body.code, 'CODE_LOCKED')

  // 锁了之后正确的码也不收，而且还没建号
  const correctWhileLocked = await rest('/auth/register/verify', { method: 'POST', body: { ticket: start.body.ticket, code } })
  assert.equal(correctWhileLocked.status, 400)
  assert.equal(correctWhileLocked.body.code, 'CODE_LOCKED')
  assert.equal(await prisma.user.findUnique({ where: { email } }), null)

  // 把发码时间往前挪过冷却，重发会发新码并重置 attempts
  await prisma.pendingRegistration.updateMany({
    where: { email },
    data: { lastSentAt: new Date(Date.now() - 61_000) },
  })
  const resend = await rest('/auth/register/resend', { method: 'POST', body: { ticket: start.body.ticket } })
  assert.equal(resend.status, 200, JSON.stringify(resend.body))

  const newCode = codeFor(email)
  const ok = await rest('/auth/register/verify', { method: 'POST', body: { ticket: start.body.ticket, code: newCode } })
  assert.equal(ok.status, 200, JSON.stringify(ok.body))
  state.userIds.push(ok.body.user.id)

  const user = await prisma.user.findUnique({ where: { email } })
  assert.ok(user, '验证通过后应该建号')
  assert.ok(user!.emailVerifiedAt)
})
