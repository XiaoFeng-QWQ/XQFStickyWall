import * as Y from 'yjs'
import crypto from 'node:crypto'
import { prisma } from '../../config/prisma'
import type { Prisma, StrokeTool } from '@prisma/client'

interface DocEntry {
  doc: Y.Doc
  refs: number
  /** 自上次落库后被改过、还没写进库的便签 id */
  dirtyNotes: Set<string>
  /** 自上次落库后被删掉、还没标记删除的便签 id */
  deletedNotes: Set<string>
  timer: NodeJS.Timeout | null
  /** 串行化 flush：同一面墙同时只有一个写入在跑，避免重复写和 MySQL 死锁 */
  chain: Promise<void>
  /** 连续失败次数：超过上限就丢弃本批，避免对着一个永远失败的写入死循环重试 */
  failures: number
}

const docs = new Map<string, DocEntry>()

const MAX_PERSIST_FAILURES = 5
const UPSERT_CHUNK = 100
const ID_CHUNK = 1000

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

function noteMap(n: any): Y.Map<any> {
  const m = new Y.Map()
  m.set('id', n.id)
  m.set('authorId', n.authorId)
  m.set('authorName', n.author?.name ?? n.authorName ?? '')
  m.set('kind', n.kind)
  m.set('x', n.x)
  m.set('y', n.y)
  m.set('width', n.width)
  m.set('height', n.height)
  m.set('rotation', n.rotation)
  m.set('zIndex', n.zIndex)
  m.set('color', n.color)
  m.set('content', n.content ?? '')
  m.set('strokes', new Y.Array())
  return m
}

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/** 便签上挂的笔迹：读成「有稳定 id 的普通对象」，老数据（没有 id）就地补一个 */
function readStrokes(m: Y.Map<any>) {
  const arr = m.get('strokes') as Y.Array<any> | undefined
  if (!arr) return []
  return arr.toArray().map((s: any) => {
    let id = s.get('id') as string | undefined
    if (!id) {
      id = crypto.randomUUID()
      s.set('id', id)
    }
    return {
      id,
      tool: (s.get('tool') === 'ERASER' ? 'ERASER' : 'BRUSH') as StrokeTool,
      color: String(s.get('color') ?? '#4a4a4a'),
      width: num(s.get('width'), 3),
      points: (s.get('points') ?? []) as Prisma.InputJsonValue,
    }
  })
}

export const yjsStore = {
  async ensureLoaded(canvasId: string) {
    const existing = docs.get(canvasId)
    if (existing) { existing.refs++; return }
    const doc = new Y.Doc()
    const notes = await prisma.stickyNote.findMany({
      where: { canvasId, status: 'NORMAL' },
      include: { strokes: true, author: { select: { name: true } } },
    })
    const notesMap = doc.getMap('notes')
    for (const n of notes) {
      const m = noteMap(n)
      // 先把 map 挂进 doc，再往里塞笔迹：没集成的 Y.Array 是读不出来的（get 会返回 undefined）
      notesMap.set(n.id, m)
      const strokes = m.get('strokes') as Y.Array<any>
      for (const s of n.strokes) {
        strokes.push([new Y.Map(Object.entries({ id: s.id, tool: s.tool, color: s.color, width: s.width, points: s.points }))])
      }
    }
    docs.set(canvasId, {
      doc, refs: 1,
      dirtyNotes: new Set(), deletedNotes: new Set(),
      timer: null, chain: Promise.resolve(), failures: 0,
    })
  },

  /** 进程退出前用：把所有已加载画布上没落库的改动一起写下去 */
  async flushAll() {
    await Promise.all([...docs.keys()].map((canvasId) => this.persist(canvasId)))
  },

  createNote(canvasId: string, note: any, author: { id: string; name: string }) {
    const e = docs.get(canvasId)
    if (!e) throw new Error('canvas not loaded')
    const notesMap = e.doc.getMap('notes')
    const id = note.id ?? `n_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    // zIndex 是 int 列，不能用 Date.now()，按当前最大值 +1 叠上去
    let maxZ = 0
    for (const [, raw] of notesMap.entries()) maxZ = Math.max(maxZ, Number((raw as Y.Map<any>).get('zIndex') ?? 0))
    const m = new Y.Map()
    m.set('id', id); m.set('authorId', author.id); m.set('authorName', author.name); m.set('kind', note.kind ?? 'TEXT')
    m.set('x', note.x ?? 0); m.set('y', note.y ?? 0); m.set('width', 220); m.set('height', 200)
    m.set('rotation', 0); m.set('zIndex', maxZ + 1); m.set('color', note.color ?? '#fff6c8')
    m.set('content', note.content ?? ''); m.set('strokes', new Y.Array())
    notesMap.set(id, m)
    e.dirtyNotes.add(id)
    e.deletedNotes.delete(id)
    this.schedulePersist(canvasId)
    return this.serializeNote(m)
  },

  patchNote(canvasId: string, noteId: string, patch: Record<string, any>) {
    const e = docs.get(canvasId)
    const m = e?.doc.getMap('notes').get(noteId) as Y.Map<any> | undefined
    if (!m) throw new Error('note not found')
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue
      m.set(k, v)
    }
    e!.dirtyNotes.add(noteId)
    this.schedulePersist(canvasId)
  },

  popStroke(canvasId: string, noteId: string) {
    const e = docs.get(canvasId)
    const m = e?.doc.getMap('notes').get(noteId) as Y.Map<any> | undefined
    if (!m) throw new Error('note not found')
    const arr = m.get('strokes') as Y.Array<any>
    if (arr.length > 0) arr.delete(arr.length - 1, 1)
    e!.dirtyNotes.add(noteId)
    this.schedulePersist(canvasId)
  },

  deleteNote(canvasId: string, noteId: string) {
    const e = docs.get(canvasId)
    if (!e) return
    e.doc.getMap('notes').delete(noteId)
    // 还没落过库的（刚建就删）直接忘掉，不然会先 INSERT 再 DELETE
    if (!e.dirtyNotes.delete(noteId)) e.deletedNotes.add(noteId)
    this.schedulePersist(canvasId)
  },

  appendStroke(canvasId: string, noteId: string, stroke: { id?: string; tool: StrokeTool; color: string; width: number; points: number[][] }) {
    const e = docs.get(canvasId)
    const m = e?.doc.getMap('notes').get(noteId) as Y.Map<any> | undefined
    if (!m) throw new Error('note not found')
    const arr = m.get('strokes') as Y.Array<any>
    // id 一定要有：落库按 id 做增量对齐，撤销也按 id 定位
    const data = { id: stroke.id ?? crypto.randomUUID(), tool: stroke.tool, color: stroke.color, width: stroke.width, points: stroke.points }
    arr.push([new Y.Map(Object.entries(data))])
    e!.dirtyNotes.add(noteId)
    this.schedulePersist(canvasId)
    return data
  },

  removeStroke(canvasId: string, noteId: string, strokeId: string) {
    const e = docs.get(canvasId)
    const m = e?.doc.getMap('notes').get(noteId) as Y.Map<any> | undefined
    if (!m) throw new Error('note not found')
    const arr = m.get('strokes') as Y.Array<any>
    const idx = arr.toArray().findIndex((s: any) => s.get('id') === strokeId)
    if (idx >= 0) arr.delete(idx, 1)
    e!.dirtyNotes.add(noteId)
    this.schedulePersist(canvasId)
  },

  /** 便签作者 id，用于「编辑者只能改自己的」判定 */
  noteAuthor(canvasId: string, noteId: string): string | null {
    const m = docs.get(canvasId)?.doc.getMap('notes').get(noteId) as Y.Map<any> | undefined
    return m ? ((m.get('authorId') as string) ?? null) : null
  },

  serializeNote(m: Y.Map<any>): { id: string; authorId: string; strokes: any[]; [k: string]: any } {
    const data = m.toJSON() as Record<string, any>
    return {
      ...data,
      strokes: (m.get('strokes') as Y.Array<any>).toArray().map((s: any) => s.toJSON()),
    } as { id: string; authorId: string; strokes: any[]; [k: string]: any }
  },

  exportSnapshot(canvasId: string) {
    const m = docs.get(canvasId)?.doc.getMap('notes')
    if (!m) return []
    return [...m.entries()].map(([, v]) => this.serializeNote(v as Y.Map<any>))
  },

  schedulePersist(canvasId: string) {
    const e = docs.get(canvasId)
    if (!e) return
    if (e.timer) clearTimeout(e.timer)
    e.timer = setTimeout(() => {
      e.timer = null
      this.persist(canvasId).catch((err) => console.error('[yjs] persist failed', canvasId, err))
    }, 500)
    // 定时器不该拖住进程退出（测试里尤其明显）
    e.timer.unref?.()
  },

  /**
   * 落库：只写「脏了的便签」和「被删的便签」，笔迹按 id 增量对齐。
   * 同一面墙的 flush 串行排队，重叠时不会重复写，也不会撞 MySQL 死锁。
   */
  persist(canvasId: string, opts: { sweep?: boolean } = {}): Promise<void> {
    const e = docs.get(canvasId)
    if (!e) return Promise.resolve()
    e.chain = e.chain
      .then(() => this.flush(canvasId, opts))
      .catch((err) => { console.error('[yjs] persist failed', canvasId, err) })
    return e.chain
  },

  async flush(canvasId: string, opts: { sweep?: boolean } = {}) {
    const e = docs.get(canvasId)
    if (!e) return
    const noteIds = [...e.dirtyNotes]
    const deletedIds = [...e.deletedNotes]
    const notesMap = e.doc.getMap('notes')

    // 只有最后一个人离开时（release）才做全量对账，日常 flush 不扫全表
    let sweepMissing: string[] = []
    if (opts.sweep) {
      const live = new Set(notesMap.keys())
      sweepMissing = deletedIds.filter((id) => !live.has(id))
    }

    if (!noteIds.length && !deletedIds.length && !opts.sweep) return

    e.dirtyNotes.clear()
    e.deletedNotes.clear()
    try {
      if (noteIds.length || deletedIds.length) await this.writeNotes(canvasId, e, noteIds, deletedIds)
      if (opts.sweep) await this.sweep(canvasId, notesMap, sweepMissing)
      e.failures = 0
    } catch (err) {
      // 写失败就把改动放回脏集合，等下一次重试；但重试不能无限循环（比如画布被硬删了）
      e.failures++
      if (e.failures > MAX_PERSIST_FAILURES) {
        console.error(`[yjs] 落库连续失败 ${e.failures} 次，丢弃本批改动 canvas=${canvasId}`, noteIds, deletedIds)
        e.failures = 0
      } else {
        for (const id of noteIds) e.dirtyNotes.add(id)
        for (const id of deletedIds) e.deletedNotes.add(id)
      }
      throw err
    }
    // flush 期间又有新改动：再排一次
    if (e.dirtyNotes.size || e.deletedNotes.size) this.schedulePersist(canvasId)
  },

  /** 脏便签 → upsert；笔迹 → 与库里按 id 做差集后增删 */
  async writeNotes(canvasId: string, e: DocEntry, noteIds: string[], deletedIds: string[]) {
    const notesMap = e.doc.getMap('notes')
    const ops: Prisma.PrismaPromise<any>[] = []
    const wanted: { noteId: string; authorId: string; strokes: ReturnType<typeof readStrokes> }[] = []

    for (const id of noteIds) {
      const m = notesMap.get(id) as Y.Map<any> | undefined
      if (!m) { deletedIds.push(id); continue }
      const data = {
        x: num(m.get('x'), 0),
        y: num(m.get('y'), 0),
        width: num(m.get('width'), 220),
        height: num(m.get('height'), 200),
        rotation: num(m.get('rotation'), 0),
        zIndex: Math.trunc(num(m.get('zIndex'), 0)),
        color: String(m.get('color') ?? '#fff6c8'),
        content: String(m.get('content') ?? ''),
        kind: String(m.get('kind') ?? 'TEXT'),
      }
      ops.push(prisma.stickyNote.upsert({
        where: { id },
        create: { id, canvasId, authorId: String(m.get('authorId')), ...data },
        update: data,
      }))
      wanted.push({
        noteId: id,
        authorId: String(m.get('authorId')),
        strokes: readStrokes(m),
      })
    }

    for (const batch of chunks(ops, UPSERT_CHUNK)) await prisma.$transaction(batch)

    if (wanted.length) {
      // 一次查出这些便签现有的笔迹 id，做差集
      const existing = await prisma.noteDrawingPath.findMany({
        where: { noteId: { in: wanted.map((w) => w.noteId) } },
        select: { id: true, noteId: true },
      })
      const have = new Map<string, Set<string>>()
      for (const row of existing) {
        if (!have.has(row.noteId)) have.set(row.noteId, new Set())
        have.get(row.noteId)!.add(row.id)
      }

      const toDelete: string[] = []
      const toInsert: { id: string; noteId: string; authorId: string; tool: StrokeTool; color: string; width: number; points: Prisma.InputJsonValue }[] = []
      for (const w of wanted) {
        const kept = have.get(w.noteId) ?? new Set<string>()
        const desired = new Set(w.strokes.map((s) => s.id))
        for (const id of kept) if (!desired.has(id)) toDelete.push(id)
        for (const s of w.strokes) {
          if (kept.has(s.id)) continue
          toInsert.push({ id: s.id, noteId: w.noteId, authorId: w.authorId, tool: s.tool, color: s.color, width: s.width, points: s.points })
        }
      }

      for (const batch of chunks(toDelete, ID_CHUNK)) {
        await prisma.noteDrawingPath.deleteMany({ where: { id: { in: batch } } })
      }
      for (const batch of chunks(toInsert, ID_CHUNK)) {
        await prisma.noteDrawingPath.createMany({ data: batch, skipDuplicates: true })
      }
    }

    if (deletedIds.length) {
      for (const batch of chunks([...new Set(deletedIds)], ID_CHUNK)) {
        await prisma.stickyNote.updateMany({
          where: { id: { in: batch }, status: 'NORMAL' },
          data: { status: 'DELETED', deletedAt: new Date() },
        })
      }
    }
  },

  /** 收尾对账：内存里没有的便签，库里也标成删除（只在最后一个人离开时跑） */
  async sweep(canvasId: string, notesMap: Y.Map<any>, extraMissing: string[]) {
    const liveIds = [...notesMap.keys()]
    const missing = new Set(extraMissing)
    if (liveIds.length) {
      const stale = await prisma.stickyNote.findMany({
        where: { canvasId, status: 'NORMAL', id: { notIn: liveIds } },
        select: { id: true },
      })
      for (const row of stale) missing.add(row.id)
    }
    for (const batch of chunks([...missing], ID_CHUNK)) {
      await prisma.stickyNote.updateMany({
        where: { id: { in: batch }, status: 'NORMAL' },
        data: { status: 'DELETED', deletedAt: new Date() },
      })
    }
  },

  release(canvasId: string): Promise<void> {
    const e = docs.get(canvasId)
    if (!e) return Promise.resolve()
    if (--e.refs > 0) return Promise.resolve()

    if (e.timer) { clearTimeout(e.timer); e.timer = null }

    const drop = () => {
      // 期间可能又有人 join 进来了（refs 被加回去），那种情况不能丢文档
      if (docs.get(canvasId) === e && e.refs <= 0) docs.delete(canvasId)
    }
    // 最后一个人离开时把没落库的改动刷下去，并和库做一次全量对账
    return this.persist(canvasId, { sweep: true }).catch(() => {}).finally(drop)
  },
}
