import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { prisma } from '../src/config/prisma'
import { yjsStore } from '../src/modules/realtime/yjs.store'

/**
 * 落库（yjsStore.persist）语义回归。
 * 优化前的实现每次 flush 都把整面墙重新 upsert 一遍、笔迹全删全建；
 * 改成「只写脏便签 + 笔迹按 id 增量对齐」之后，这里守住三件事：
 *   1. 没改的便签不能被写（否则 updatedAt 被刷、性能回到老样子）
 *   2. 改动必须真的落库（新建 / 改字 / 坐标 / 笔迹增删 / 软删）
 *   3. 最后一个人离开（release）时要把没落库的改动补上，并对库做一次对账
 */

const tag = crypto.randomUUID().replace(/-/g, '').slice(0, 8)
let userId = ''
let canvasId = ''
let baselineIds: string[] = []

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function updatedAtMap() {
  const rows = await prisma.stickyNote.findMany({
    where: { canvasId, status: 'NORMAL' },
    select: { id: true, updatedAt: true },
  })
  return new Map(rows.map((r) => [r.id, r.updatedAt.getTime()]))
}

function diffIds(before: Map<string, number>, current: Map<string, number>) {
  const changed: string[] = []
  for (const [id, ts] of current) if (before.get(id) !== ts) changed.push(id)
  return changed
}

async function mkCanvas(name: string) {
  const canvas = await prisma.canvas.create({
    data: { name, ownerId: userId, members: { create: { userId, role: 'OWNER' } } },
  })
  return canvas.id
}

before(async () => {
  const user = await prisma.user.create({
    data: { email: `t_persist_${tag}@example.com`, name: '落库测试', emailVerifiedAt: new Date() },
  })
  userId = user.id
  canvasId = await mkCanvas(`落库测试墙 ${tag}`)

  // 库里先有 50 张便签、每张 2 条笔迹，作为「没被改就不该动」的基线
  const notes = Array.from({ length: 50 }, (_, i) => ({
    id: `p_${tag}_${i}`, canvasId, authorId: userId, content: `基线便签 ${i}`, x: i * 10, y: i * 10, zIndex: i,
  }))
  await prisma.stickyNote.createMany({ data: notes })
  await prisma.noteDrawingPath.createMany({
    data: notes.flatMap((n) => [0, 1].map((s) => ({
      id: `${n.id}_s${s}`, noteId: n.id, authorId: userId, tool: 'BRUSH' as const, color: '#4a4a4a', width: 2,
      points: [[1, 1], [5, 5]] as unknown as object,
    }))),
  })
  baselineIds = notes.map((n) => n.id)
  await yjsStore.ensureLoaded(canvasId)
})

after(async () => {
  await yjsStore.persist(canvasId)
  await yjsStore.release(canvasId)
  await prisma.noteDrawingPath.deleteMany({ where: { note: { canvasId } } })
  await prisma.stickyNote.deleteMany({ where: { canvasId } })
  await prisma.canvasMember.deleteMany({ where: { canvasId } })
  await prisma.canvas.deleteMany({ where: { id: canvasId } })
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.$disconnect()
})

test('改一张便签只写这一行，其余便签的 updatedAt 不动', async () => {
  const before = await updatedAtMap()
  await sleep(5) // 让 MySQL 的 DATETIME(3) 能区分前后
  yjsStore.patchNote(canvasId, baselineIds[0], { content: '改过的内容' })
  await yjsStore.persist(canvasId)

  const changed = diffIds(before, await updatedAtMap())
  assert.deepEqual(changed, [baselineIds[0]], '只应该写入被改的那一张')

  const row = await prisma.stickyNote.findUnique({ where: { id: baselineIds[0] } })
  assert.equal(row?.content, '改过的内容')
})

test('新建便签及时落库，且不在 flush 时连带写老便签', async () => {
  const before = await updatedAtMap()
  const created = yjsStore.createNote(canvasId, { x: 7, y: 8, content: '新便签' }, { id: userId, name: '落库测试' })
  await sleep(5)
  await yjsStore.persist(canvasId)

  const row = await prisma.stickyNote.findUnique({ where: { id: created.id } })
  assert.equal(row?.content, '新便签')
  assert.equal(row?.x, 7)
  assert.equal(row?.status, 'NORMAL')

  const changed = diffIds(before, await updatedAtMap())
  assert.deepEqual(changed.sort(), [created.id].sort())
})

test('笔迹按 id 增量增删：没动的笔迹行不会被重写', async () => {
  const note = yjsStore.createNote(canvasId, { x: 1, y: 1 }, { id: userId, name: '落库测试' })
  const s1 = yjsStore.appendStroke(canvasId, note.id, { id: `${tag}_s1`, tool: 'BRUSH', color: '#111', width: 3, points: [[0, 0], [4, 4]] })
  const s2 = yjsStore.appendStroke(canvasId, note.id, { id: `${tag}_s2`, tool: 'BRUSH', color: '#222', width: 3, points: [[1, 1], [6, 6]] })
  await yjsStore.persist(canvasId)

  let rows = await prisma.noteDrawingPath.findMany({ where: { noteId: note.id }, orderBy: { createdAt: 'asc' } })
  assert.deepEqual(rows.map((r) => r.id).sort(), [s1.id, s2.id].sort())
  const createdAt = new Map(rows.map((r) => [r.id, r.createdAt.getTime()]))

  // 再加一笔：只应插入这一行，前两行不动
  await sleep(5)
  yjsStore.appendStroke(canvasId, note.id, { id: `${tag}_s3`, tool: 'BRUSH', color: '#333', width: 3, points: [[2, 2], [8, 8]] })
  await yjsStore.persist(canvasId)
  rows = await prisma.noteDrawingPath.findMany({ where: { noteId: note.id }, orderBy: { createdAt: 'asc' } })
  assert.equal(rows.length, 3)
  assert.equal(rows.find((r) => r.id === s1.id)?.createdAt.getTime(), createdAt.get(s1.id))
  assert.equal(rows.find((r) => r.id === s2.id)?.createdAt.getTime(), createdAt.get(s2.id))

  // 撤销一笔：只应删掉那一行
  yjsStore.removeStroke(canvasId, note.id, s1.id)
  await yjsStore.persist(canvasId)
  rows = await prisma.noteDrawingPath.findMany({ where: { noteId: note.id } })
  assert.deepEqual(rows.map((r) => r.id).sort(), [s2.id, `${tag}_s3`].sort())

  // 库里老数据的笔迹 id 和 Y 里的 id 是同一套（ensureLoaded 按库里的 id 建），
  // 所以只改便签文字时，它的老笔迹一行都不该被重写
  const legacyNote = baselineIds[1]
  const legacyBefore = await prisma.noteDrawingPath.findMany({ where: { noteId: legacyNote }, orderBy: { id: 'asc' } })
  assert.equal(legacyBefore.length, 2)
  await sleep(5)
  yjsStore.patchNote(canvasId, legacyNote, { content: '老便签改字' })
  await yjsStore.persist(canvasId)
  const legacyAfter = await prisma.noteDrawingPath.findMany({ where: { noteId: legacyNote }, orderBy: { id: 'asc' } })
  assert.deepEqual(legacyAfter.map((r) => r.id), legacyBefore.map((r) => r.id), '老笔迹不能被重建')
  assert.deepEqual(
    legacyAfter.map((r) => r.createdAt.getTime()),
    legacyBefore.map((r) => r.createdAt.getTime()),
  )
})

test('删除便签落库为软删，且不再出现在快照里', async () => {
  const note = yjsStore.createNote(canvasId, { x: 3, y: 3, content: '待删除' }, { id: userId, name: '落库测试' })
  await yjsStore.persist(canvasId)

  yjsStore.deleteNote(canvasId, note.id)
  await yjsStore.persist(canvasId)

  const row = await prisma.stickyNote.findUnique({ where: { id: note.id } })
  assert.equal(row?.status, 'DELETED')
  assert.ok(row?.deletedAt)
  assert.equal(yjsStore.exportSnapshot(canvasId).some((n: any) => n.id === note.id), false)
})

test('刚建就删（还没落过库）不会在库里留下空行', async () => {
  const before = await prisma.stickyNote.count({ where: { canvasId } })
  const note = yjsStore.createNote(canvasId, { x: 4, y: 4 }, { id: userId, name: '落库测试' })
  yjsStore.deleteNote(canvasId, note.id)
  await yjsStore.persist(canvasId)

  assert.equal(await prisma.stickyNote.count({ where: { canvasId } }), before)
  assert.equal(await prisma.stickyNote.findUnique({ where: { id: note.id } }), null)
})

test('连续两次 flush 串行执行，不会重复写或死锁', async () => {
  const note = yjsStore.createNote(canvasId, { x: 5, y: 5 }, { id: userId, name: '落库测试' })
  yjsStore.patchNote(canvasId, note.id, { content: 'A' })
  yjsStore.patchNote(canvasId, note.id, { content: 'AB' })
  await Promise.all([yjsStore.persist(canvasId), yjsStore.persist(canvasId)])

  const row = await prisma.stickyNote.findUnique({ where: { id: note.id } })
  assert.equal(row?.content, 'AB')
  assert.equal(await prisma.stickyNote.count({ where: { id: note.id } }), 1)
})

test('release 时把没落库的改动补上，并对库做一次对账', async () => {
  const other = await mkCanvas(`落库对账墙 ${tag}`)
  await prisma.stickyNote.createMany({
    data: [
      { id: `q_${tag}_live`, canvasId: other, authorId: userId, content: '内存里还在' },
      { id: `q_${tag}_ghost`, canvasId: other, authorId: userId, content: '库里多出来的' },
    ],
  })
  await yjsStore.ensureLoaded(other)
  // 模拟：这条便签在内存里已经没了（别的进程/历史遗留），库里还留着
  yjsStore.deleteNote(other, `q_${tag}_ghost`)
  const pending = yjsStore.createNote(other, { x: 9, y: 9, content: 'release 前没来得及落库' }, { id: userId, name: '落库测试' })

  // refs 归零 → 刷盘 + 对账 + 丢掉文档
  await yjsStore.release(other)

  const ghost = await prisma.stickyNote.findUnique({ where: { id: `q_${tag}_ghost` } })
  assert.equal(ghost?.status, 'DELETED', '对账应该把库里多出来的便签软删')
  const live = await prisma.stickyNote.findUnique({ where: { id: `q_${tag}_live` } })
  assert.equal(live?.status, 'NORMAL')
  const created = await prisma.stickyNote.findUnique({ where: { id: pending.id } })
  assert.equal(created?.content, 'release 前没来得及落库', 'release 必须先刷盘')

  await prisma.stickyNote.deleteMany({ where: { canvasId: other } })
  await prisma.canvasMember.deleteMany({ where: { canvasId: other } })
  await prisma.canvas.deleteMany({ where: { id: other } })
})
