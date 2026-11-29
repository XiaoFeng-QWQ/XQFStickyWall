import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import crypto from 'node:crypto'
import bcrypt from 'bcryptjs'
import { Server } from 'socket.io'
import { io as clientIo, type Socket as ClientSocket } from 'socket.io-client'
import { app } from '../src/app'
import { prisma } from '../src/config/prisma'
import { registerGateway } from '../src/modules/realtime/gateway'
import { yjsStore } from '../src/modules/realtime/yjs.store'
import { redis } from '../src/config/redis'

/**
 * 实时层权限回归测试。
 * 核心不变量：socket 上的写事件只能作用于「这条连接真的 canvas:join 过的那面墙」。
 * 之前的 bug：角色是 socket 全局状态，payload 里的 canvasId 不做校验，
 * 于是任何登录用户加入自己的墙（OWNER）后就能改写别人私密墙里的便签。
 *
 * 跑法：cd server && npm test       （需要本机 MySQL + Redis 可用，见 server/.env）
 */

type User = { id: string; token: string }
type Canvas = { id: string; name: string }

const state: { server?: http.Server; io?: Server; base?: string; users: User[]; canvases: Canvas[]; closers: (() => void)[] } = {
  users: [],
  canvases: [],
  closers: [],
}

const uid = () => crypto.randomUUID().replace(/-/g, '').slice(0, 10)

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`timeout: ${label}`)), ms)),
  ])
}

async function rest(path: string, init: { method?: string; body?: unknown; token?: string } = {}) {
  const res = await fetch(`${state.base}/api${path}`, {
    method: init.method ?? 'GET',
    headers: { 'content-type': 'application/json', ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
  const body = await res.json().catch(() => null)
  return { status: res.status, body }
}

async function mkUser(name: string, role: 'USER' | 'ADMIN' = 'USER'): Promise<User> {
  const email = `t_${name}_${uid()}@example.com`
  const user = await prisma.user.create({
    data: { email, username: `t_${name}_${uid()}`.slice(0, 32), name, role, passwordHash: await bcrypt.hash('Passw0rd!', 10), emailVerifiedAt: new Date() },
  })
  const login = await rest('/auth/login', { method: 'POST', body: { identifier: email, password: 'Passw0rd!' } })
  assert.equal(login.status, 200, `登录失败：${JSON.stringify(login.body)}`)
  const out = { id: user.id, token: login.body.access as string }
  state.users.push(out)
  return out
}

async function mkCanvas(name: string, ownerId: string, opts: { visibility?: 'PUBLIC' | 'PRIVATE'; publicRole?: 'EDITOR' | 'VIEWER' } = {}) {
  const canvas = await prisma.canvas.create({
    data: {
      name, ownerId,
      visibility: opts.visibility ?? 'PRIVATE',
      publicRole: opts.publicRole ?? 'VIEWER',
      members: { create: { userId: ownerId, role: 'OWNER' } },
    },
  })
  state.canvases.push({ id: canvas.id, name })
  return canvas
}

async function mkNote(canvasId: string, authorId: string, content: string) {
  return prisma.stickyNote.create({ data: { canvasId, authorId, content } })
}

function connect(token?: string): ClientSocket {
  const s = clientIo(state.base!, { transports: ['websocket'], auth: token ? { token } : {} })
  state.closers.push(() => s.close())
  return s
}

const connected = (s: ClientSocket) => withTimeout(new Promise<void>((r) => s.once('connect', () => r())), 4000, 'connect')

function join(s: ClientSocket, canvasId: string) {
  return withTimeout(new Promise<any>((r) => s.emit('canvas:join', { canvasId }, r)), 4000, 'canvas:join')
}

function emitAck(s: ClientSocket, event: string, payload: unknown) {
  return withTimeout(new Promise<any>((r) => s.emit(event, payload, r)), 4000, event)
}

function nextEvent(s: ClientSocket, event: string) {
  return withTimeout(new Promise<any>((r) => s.once(event, r)), 4000, `event ${event}`)
}

// —— fixtures ——
let owner: User
let attacker: User
let adminUser: User
let victim: { id: string; noteId: string }
let attackerOwn: Canvas

before(async () => {
  state.server = http.createServer(app)
  state.io = new Server(state.server, { cors: { origin: '*' }, transports: ['websocket', 'polling'] })
  registerGateway(state.io)
  await new Promise<void>((r) => state.server!.listen(0, '127.0.0.1', () => r()))
  state.base = `http://127.0.0.1:${(state.server!.address() as AddressInfo).port}`

  owner = await mkUser('owner')
  attacker = await mkUser('attacker')
  adminUser = await mkUser('admin', 'ADMIN')

  victim = { id: '', noteId: '' }
  const victimCanvas = await mkCanvas('受害者私密墙', owner.id)
  victim.id = victimCanvas.id
  victim.noteId = (await mkNote(victimCanvas.id, owner.id, '受害者的便签')).id

  attackerOwn = await mkCanvas('攻击者自己的墙', attacker.id)
})

after(async () => {
  // 先关连接，让服务端的 disconnect（会 release、把待落库的改动刷下去）跑完，再删测试数据
  for (const close of state.closers) close()
  await new Promise((r) => setTimeout(r, 200))
  for (const canvas of state.canvases) await yjsStore.persist(canvas.id).catch(() => {})
  await new Promise<void>((r) => state.io?.close(() => r()) ?? r())
  await new Promise<void>((r) => state.server?.close(() => r()) ?? r())
  state.server?.closeAllConnections()

  await prisma.noteDrawingPath.deleteMany({ where: { note: { canvasId: { in: state.canvases.map((c) => c.id) } } } })
  await prisma.stickyNote.deleteMany({ where: { canvasId: { in: state.canvases.map((c) => c.id) } } })
  await prisma.canvas.deleteMany({ where: { id: { in: state.canvases.map((c) => c.id) } } })
  await prisma.refreshToken.deleteMany({ where: { userId: { in: state.users.map((u) => u.id) } } })
  await prisma.user.deleteMany({ where: { id: { in: state.users.map((u) => u.id) } } })
  // 清掉测试画布在 Redis 里留下的在线状态（不然会挂在共享 Redis 里等 TTL）
  const presenceKeys = (await Promise.all(state.canvases.map((c) => redis.keys(`canvas:${c.id}:*`)))).flat()
  if (presenceKeys.length) await redis.del(...presenceKeys)
  // 这两条是长连接：不主动关掉，node --test 会一直卡在事件循环里
  await prisma.$disconnect()
  await redis.quit()
})

test('socket 写事件只能作用于自己 join 过的画布', async (t) => {
  await t.test('OWNER 身份也不能改写别人的私密墙', async () => {
    const adminSock = connect(owner.token)
    await connected(adminSock)
    const vJoin = await join(adminSock, victim.id)
    assert.equal(vJoin.ok, true)
    assert.equal(vJoin.role, 'OWNER')

    const atk = connect(attacker.token)
    await connected(atk)
    const ownJoin = await join(atk, attackerOwn.id)
    assert.equal(ownJoin.role, 'OWNER') // 在自己的墙上确实是 OWNER

    // 所有写事件，payload 里换成受害者的画布
    const cases: [string, unknown][] = [
      ['note:create', { canvasId: victim.id, note: { x: 1, y: 1, content: '越权插入' } }],
      ['note:update', { canvasId: victim.id, noteId: victim.noteId, patch: { content: '越权改写' } }],
      ['note:move', { canvasId: victim.id, noteId: victim.noteId, x: 9999 }],
      ['note:stroke', { canvasId: victim.id, noteId: victim.noteId, stroke: { tool: 'BRUSH', color: '#f00', width: 4, points: [[0, 0], [9, 9]] } }],
      ['note:delete', { canvasId: victim.id, noteId: victim.noteId }],
    ]
    for (const [event, payload] of cases) {
      const ack = await emitAck(atk, event, payload)
      assert.equal(ack?.ok, false, `${event} 应该被拒`)
      assert.equal(ack.code, 'NOT_JOINED', `${event} 应该返回 NOT_JOINED，实际 ${ack.code}`)
    }

    // 服务端内存快照里受害者便签没有被改动
    const rejoin = await join(adminSock, victim.id)
    const note = rejoin.snapshot.find((n: any) => n.id === victim.noteId)
    assert.equal(note.content, '受害者的便签')
    assert.equal(note.strokes?.length, 0)
    assert.equal(note.x, 0)

    const count = await prisma.stickyNote.count({ where: { canvasId: victim.id, status: 'NORMAL' } })
    assert.equal(count, 1, '受害者墙里不该多出便签')
  })

  await t.test('只加入公共墙（EDITOR）也不能写别人的私密墙', async () => {
    const publicCanvas = await mkCanvas('测试公开墙', owner.id, { visibility: 'PUBLIC', publicRole: 'EDITOR' })
    const atk = connect(attacker.token)
    await connected(atk)
    const j = await join(atk, publicCanvas.id)
    assert.equal(j.role, 'EDITOR')

    const ack = await emitAck(atk, 'note:create', { canvasId: victim.id, note: { x: 5, y: 5, content: '越权' } })
    assert.equal(ack.code, 'NOT_JOINED')

    // 在自己被授权的墙上仍然能写（没被误伤）
    const ok = await emitAck(atk, 'note:create', { canvasId: publicCanvas.id, note: { x: 5, y: 5, content: '正常' } })
    assert.equal(ok.ok, true)
  })

  await t.test('未登录游客只读', async () => {
    const publicCanvas = await mkCanvas('游客公开墙', owner.id, { visibility: 'PUBLIC', publicRole: 'EDITOR' })
    const guest = connect()
    await connected(guest)
    const j = await join(guest, publicCanvas.id)
    assert.equal(j.role, 'VIEWER')
    const ack = await emitAck(guest, 'note:create', { canvasId: publicCanvas.id, note: { x: 1, y: 1 } })
    assert.equal(ack.code, 'FORBIDDEN_VIEWER')
  })

  await t.test('被移出成员后立即失去写权限（不用等客户端自觉重新入房）', async () => {
    const canvas = await mkCanvas('踢人测试墙', owner.id)
    await prisma.canvasMember.create({ data: { canvasId: canvas.id, userId: attacker.id, role: 'EDITOR' } })

    const atk = connect(attacker.token)
    await connected(atk)
    const j = await join(atk, canvas.id)
    assert.equal(j.role, 'EDITOR')

    const before = await emitAck(atk, 'note:create', { canvasId: canvas.id, note: { x: 1, y: 1 } })
    assert.equal(before.ok, true)

    // 墙主通过 REST 踢人（走真实路由，验证 routes → gateway 的联动）
    const kicked = nextEvent(atk, 'membership:changed')
    const del = await rest(`/canvases/${canvas.id}/members/${attacker.id}`, { method: 'DELETE', token: owner.token })
    assert.equal(del.status, 204)
    const evt = await kicked
    assert.equal(evt.canvasId, canvas.id)

    const after = await emitAck(atk, 'note:create', { canvasId: canvas.id, note: { x: 2, y: 2 } })
    assert.equal(after.ok, false)
    assert.equal(after.code, 'NOT_JOINED', '被踢的连接应该已经被移出房间')
  })

  await t.test('改成私密后，房间里的非成员立刻被摘掉权限', async () => {
    const canvas = await mkCanvas('要改成私密的墙', owner.id, { visibility: 'PUBLIC', publicRole: 'EDITOR' })
    const atk = connect(attacker.token)
    await connected(atk)
    await join(atk, canvas.id)
    assert.equal((await emitAck(atk, 'note:create', { canvasId: canvas.id, note: { x: 1, y: 1 } })).ok, true)

    // 墙主通过 REST 改成私密
    const changed = nextEvent(atk, 'membership:changed')
    const patch = await rest(`/canvases/${canvas.id}`, { method: 'PATCH', token: owner.token, body: { visibility: 'PRIVATE' } })
    assert.equal(patch.status, 200)
    const evt = await changed
    assert.equal(evt.reason, 'visibility')

    const after = await emitAck(atk, 'note:create', { canvasId: canvas.id, note: { x: 2, y: 2 } })
    assert.equal(after.code, 'NOT_JOINED')

    // 而且重新 join 会被拒
    const rejoin = await join(atk, canvas.id)
    assert.equal(rejoin.ok, false)
    assert.equal(rejoin.code, 'FORBIDDEN')
  })

  await t.test('被降级为 VIEWER 后就地失效（不必等重连）', async () => {
    const canvas = await mkCanvas('降级测试墙', owner.id)
    await prisma.canvasMember.create({ data: { canvasId: canvas.id, userId: attacker.id, role: 'EDITOR' } })

    const atk = connect(attacker.token)
    await connected(atk)
    assert.equal((await join(atk, canvas.id)).role, 'EDITOR')

    const changed = nextEvent(atk, 'membership:changed')
    const patched = await rest(`/canvases/${canvas.id}/members/${attacker.id}/role`, { method: 'PATCH', token: owner.token, body: { role: 'VIEWER' } })
    assert.equal(patched.status, 200)
    await changed

    const ack = await emitAck(atk, 'note:create', { canvasId: canvas.id, note: { x: 1, y: 1 } })
    assert.equal(ack.code, 'FORBIDDEN_VIEWER')
  })

  await t.test('便签 patch 只接受白名单字段（塞坏 strokes 会让整面墙 join 崩）', async () => {
    const sock = connect(owner.token)
    await connected(sock)
    const j = await join(sock, victim.id)
    assert.equal(j.role, 'OWNER')

    const created = await emitAck(sock, 'note:create', { canvasId: victim.id, note: { x: 3, y: 4, content: '原名' } })
    assert.equal(created.ok, true)
    const id = created.note.id

    const upd = await emitAck(sock, 'note:update', {
      canvasId: victim.id, noteId: id,
      patch: { content: '改过', strokes: 'oops', authorId: 'spoofed', id: 'hacked', width: 'NaN', zIndex: 1.9 },
    })
    assert.equal(upd.ok, true)

    const again = await join(sock, victim.id)
    const note = again.snapshot.find((n: any) => n.id === id)
    assert.equal(note.content, '改过')
    assert.ok(Array.isArray(note.strokes), 'strokes 必须还是数组')
    assert.equal(note.authorId, owner.id, 'authorId 不能被客户端改写')
    assert.equal(note.id, id)
    assert.equal(note.width, 220)
    assert.equal(note.zIndex, 1)

    // 全是非法字段 → 明确报错，而不是静默写脏数据
    const bad = await emitAck(sock, 'note:update', { canvasId: victim.id, noteId: id, patch: { strokes: 'oops', authorId: 'x' } })
    assert.equal(bad.code, 'EMPTY_PATCH')
  })

  await t.test('socket 写入的便签与笔迹真的落库（撤销的那笔不进库）', async () => {
    const canvas = await mkCanvas('落库联动墙', owner.id)
    const sock = connect(owner.token)
    await connected(sock)
    await join(sock, canvas.id)

    const created = await emitAck(sock, 'note:create', { canvasId: canvas.id, note: { x: 10, y: 20, content: '落库检查' } })
    assert.equal(created.ok, true)

    const keep = (await emitAck(sock, 'note:stroke', {
      canvasId: canvas.id, noteId: created.note.id,
      stroke: { id: `${canvas.id}_keep`, tool: 'BRUSH', color: '#111', width: 2, points: [[0, 0], [3, 3]] },
    })).stroke
    const undoMe = (await emitAck(sock, 'note:stroke', {
      canvasId: canvas.id, noteId: created.note.id,
      stroke: { id: `${canvas.id}_undo`, tool: 'BRUSH', color: '#222', width: 2, points: [[1, 1], [4, 4]] },
    })).stroke
    assert.equal(keep?.id, `${canvas.id}_keep`)
    assert.equal(undoMe?.id, `${canvas.id}_undo`)

    const undo = await emitAck(sock, 'note:stroke-undo', { canvasId: canvas.id, noteId: created.note.id, strokeId: undoMe.id })
    assert.equal(undo.ok, true)

    // 等 500ms 去抖落库
    await new Promise((r) => setTimeout(r, 900))

    const row = await prisma.stickyNote.findUnique({ where: { id: created.note.id } })
    assert.equal(row?.content, '落库检查')
    assert.equal(row?.x, 10)
    assert.equal(row?.status, 'NORMAL')

    const strokes = await prisma.noteDrawingPath.findMany({ where: { noteId: created.note.id } })
    assert.deepEqual(strokes.map((s) => s.id), [keep.id], '撤销掉的那一笔不该留在库里')
  })
})

test('管理台「在线协作」按真实连接统计，不含游客和历史残留', async () => {
  const pub = await mkCanvas('在线数公开墙', owner.id, { visibility: 'PUBLIC' })
  const stats = async () => (await rest('/admin/stats', { token: adminUser.token })).body.online as number

  const base = await stats()

  const guest = connect()
  await connected(guest)
  assert.equal((await join(guest, pub.id)).ok, true)
  assert.equal(await stats(), base, '游客不算在「在线协作」里')

  // 换一个没连过的新账号，避免和之前的用例重复计数
  const probe = await mkUser('probe')
  const probeSock = connect(probe.token)
  await connected(probeSock)
  await join(probeSock, pub.id)
  assert.equal(await stats(), base + 1, '登录用户连上后应该 +1')

  probeSock.close()
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(await stats(), base, '断开后应该立刻减回去')
})
