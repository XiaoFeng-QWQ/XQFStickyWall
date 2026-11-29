/**
 * 落库（persist）性能基线 / 回归脚本。
 *
 * 造一面 N 张便签、每张 K 条笔迹的墙，改一张便签，然后直接调 yjsStore.persist()，
 * 看「这一次 flush 写了多少行、花了多久」。
 *
 * 跑法：cd server && npx tsx scripts/bench-persist.ts [N] [K]
 * 默认 2000 张便签 / 每张 3 条笔迹（和 README 里说的性能场景一致）。
 */
import { prisma } from '../src/config/prisma'
import { yjsStore } from '../src/modules/realtime/yjs.store'

const CANVAS = 'canvas_perf_bench'
const N = Number(process.argv[2] ?? 2000)
const K = Number(process.argv[3] ?? 3)

async function seed() {
  const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' } })
  if (!admin) throw new Error('没有管理员账号，先跑 npx prisma db seed')

  await prisma.canvas.delete({ where: { id: CANVAS } }).catch(() => {})
  await prisma.canvas.create({
    data: { id: CANVAS, name: '压测墙', ownerId: admin.id, members: { create: { userId: admin.id, role: 'OWNER' } } },
  })

  const notes = Array.from({ length: N }, (_, i) => ({
    id: `bench_note_${i}`,
    canvasId: CANVAS,
    authorId: admin.id,
    content: `便签 ${i}`,
    x: (i % 50) * 260,
    y: Math.floor(i / 50) * 240,
    zIndex: i,
    color: '#fff6c8',
  }))
  for (let i = 0; i < notes.length; i += 500) await prisma.stickyNote.createMany({ data: notes.slice(i, i + 500) })

  if (K > 0) {
    const strokes = notes.flatMap((n) =>
      Array.from({ length: K }, (_, s) => ({
        id: `${n.id}_s${s}`,
        noteId: n.id,
        authorId: admin.id,
        tool: 'BRUSH' as const,
        color: '#4a4a4a',
        width: 3,
        points: [[1, 1], [10, 10], [20, 8]] as unknown as object,
      })),
    )
    for (let i = 0; i < strokes.length; i += 1000) await prisma.noteDrawingPath.createMany({ data: strokes.slice(i, i + 1000) })
  }
  return { noteId: 'bench_note_7', adminId: admin.id }
}

async function main() {
  const { noteId } = await seed()
  console.log(`[bench] ${N} 张便签 × ${K} 条笔迹，画布 ${CANVAS}`)

  const tLoad = performance.now()
  await yjsStore.ensureLoaded(CANVAS)
  console.log(`[bench] ensureLoaded（把整面墙塞进内存 Y.Doc）: ${(performance.now() - tLoad).toFixed(0)}ms`)

  // —— 场景 1：拖一下就停（只改一个便签的坐标）——
  const t1Wall = new Date()
  yjsStore.patchNote(CANVAS, noteId, { x: 4321 })
  const t1 = performance.now()
  await yjsStore.persist(CANVAS)
  const ms1 = performance.now() - t1
  const touched1 = await prisma.stickyNote.count({ where: { canvasId: CANVAS, updatedAt: { gte: t1Wall } } })
  const strokes1 = await prisma.noteDrawingPath.count({ where: { note: { canvasId: CANVAS }, createdAt: { gte: t1Wall } } })
  console.log(`[bench] 改 1 张便签 → flush ${ms1.toFixed(0)}ms | 被 UPDATE 的便签 ${touched1}/${N} | 被重写的笔迹行 ${strokes1}/${N * K}`)

  // —— 场景 2：在这张便签上画一笔 ——
  const t2Wall = new Date()
  yjsStore.appendStroke(CANVAS, noteId, { id: `bench_extra_${Date.now()}`, tool: 'BRUSH', color: '#4a4a4a', width: 3, points: [[1, 1], [50, 50]] })
  const t2 = performance.now()
  await yjsStore.persist(CANVAS)
  const ms2 = performance.now() - t2
  const strokes2 = await prisma.noteDrawingPath.count({ where: { note: { canvasId: CANVAS }, createdAt: { gte: t2Wall } } })
  console.log(`[bench] 画 1 笔 → flush ${ms2.toFixed(0)}ms | 被重写的笔迹行 ${strokes2}/${N * K}`)

  yjsStore.release(CANVAS)
  await prisma.canvas.delete({ where: { id: CANVAS } }).catch(() => {})
  console.log('[bench] 已清理压测数据')
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1 })
  .finally(() => prisma.$disconnect())
