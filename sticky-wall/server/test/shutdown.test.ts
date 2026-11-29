import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import crypto from 'node:crypto'
import { Server } from 'socket.io'
import { app } from '../src/app'
import { prisma } from '../src/config/prisma'
import { redis } from '../src/config/redis'
import { registerGateway } from '../src/modules/realtime/gateway'
import { yjsStore } from '../src/modules/realtime/yjs.store'
import { gracefulShutdown } from '../src/shutdown'

/**
 * 退出前落库（gracefulShutdown）回归。
 * 便签落库有 500ms 去抖，容器 restart / kill 时最后半秒的改动本来会丢；
 * 这里验证：杀掉进程前调用 gracefulShutdown 能把内存里还没写的便签补进库。
 */

const tag = crypto.randomUUID().replace(/-/g, '').slice(0, 8)
let userId = ''
let canvasId = ''
let server: http.Server
let io: Server

before(async () => {
  const user = await prisma.user.create({
    data: { email: `t_shutdown_${tag}@example.com`, name: '退出测试', emailVerifiedAt: new Date() },
  })
  userId = user.id
  const canvas = await prisma.canvas.create({
    data: { name: `退出测试墙 ${tag}`, ownerId: userId, members: { create: { userId, role: 'OWNER' } } },
  })
  canvasId = canvas.id

  server = http.createServer(app)
  io = new Server(server, { transports: ['websocket', 'polling'] })
  registerGateway(io)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))

  await yjsStore.ensureLoaded(canvasId)
})

after(async () => {
  // gracefulShutdown 已经关过 io/server；这里只清数据
  await prisma.noteDrawingPath.deleteMany({ where: { note: { canvasId } } })
  await prisma.stickyNote.deleteMany({ where: { canvasId } })
  await prisma.canvasMember.deleteMany({ where: { canvasId } })
  await prisma.canvas.deleteMany({ where: { id: canvasId } })
  await prisma.user.deleteMany({ where: { id: userId } })
  const keys = await redis.keys(`canvas:${canvasId}:*`)
  if (keys.length) await redis.del(...keys)
  await prisma.$disconnect()
  await redis.quit()
})

test('退出前把还没到去抖时间的改动写进库', async () => {
  // 建在内存里，500ms 内不落库
  const note = yjsStore.createNote(canvasId, { x: 11, y: 22, content: '最后半秒写的' }, { id: userId, name: '退出测试' })
  yjsStore.appendStroke(canvasId, note.id, { id: `${tag}_s1`, tool: 'BRUSH', color: '#111', width: 2, points: [[0, 0], [3, 3]] })

  assert.equal(await prisma.stickyNote.findUnique({ where: { id: note.id } }), null, '此刻不该已经在库里')

  await gracefulShutdown(io, { exit: false })

  const row = await prisma.stickyNote.findUnique({ where: { id: note.id } })
  assert.equal(row?.content, '最后半秒写的')
  assert.equal(row?.x, 11)
  assert.equal(row?.y, 22)

  const strokes = await prisma.noteDrawingPath.findMany({ where: { noteId: note.id } })
  assert.deepEqual(strokes.map((s) => s.id), [`${tag}_s1`])
})
