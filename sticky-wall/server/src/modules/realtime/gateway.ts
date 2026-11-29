import type { Server, Socket } from 'socket.io'
import crypto from 'node:crypto'
import { verifyAccess } from '../../lib/jwt'
import { prisma } from '../../config/prisma'
import { assertCanvasRole, canEdit, CanvasAccessError } from '../canvases/guard'
import { yjsStore } from './yjs.store'
import { presence } from './presence'
import { setIo, getIo, getUserSockets } from './io'
import { logger } from '../../config/logger'
import type { CanvasRole } from '@prisma/client'
import type { JoinAck } from '@xqf/shared'

const PALETTE = ['#9fb6c4', '#d9a6a6', '#e8cf8f', '#a9c0a0', '#b9aec8']

function userColor(id: string) {
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return PALETTE[h % PALETTE.length]
}

/** 未登录访客：只读身份，id 带 guest- 前缀，不落库 */
function guestUser() {
  return {
    id: `guest-${crypto.randomUUID()}`,
    name: '游客',
    avatar: null as string | null,
    color: '#bdb6a6',
    guest: true,
  }
}

const room = (canvasId: string) => `canvas:${canvasId}`

/**
 * 一个连接上「已 join 的画布 → 角色」。
 * 写事件只认这张表里的 canvasId：payload 里随便填别人的画布会被拒（NOT_JOINED）。
 */
type Roles = Map<string, CanvasRole>
const rolesOf = (socket: { data: any }): Roles => socket.data.roles as Roles

function roleIn(socket: Socket, canvasId: unknown): CanvasRole | undefined {
  if (typeof canvasId !== 'string' || !canvasId) return undefined
  return rolesOf(socket).get(canvasId)
}

// —— 写入字段白名单：不让客户端往 Y.Map 里塞任意 key（塞坏 strokes 会让整面墙 join 崩）——
const NUM_FIELDS = ['x', 'y', 'width', 'height', 'rotation', 'zIndex'] as const
const STR_FIELDS = { color: 16, content: 20000, kind: 16 } as const

function sanitizePatch(raw: unknown): Record<string, string | number> {
  const src = (raw ?? {}) as Record<string, unknown>
  const out: Record<string, string | number> = {}
  for (const k of NUM_FIELDS) {
    const v = src[k]
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = k === 'zIndex' ? Math.trunc(v) : v
  }
  for (const [k, max] of Object.entries(STR_FIELDS)) {
    const v = src[k]
    if (typeof v === 'string') out[k] = v.slice(0, max)
  }
  return out
}

/** 笔迹做个大小上限，避免一条超大 points 把服务端内存打爆 */
function sanitizeStroke(raw: any) {
  const pts = Array.isArray(raw?.points) ? raw.points : []
  const points = pts
    .filter((p: unknown) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .slice(0, 10000)
  if (!points.length) return null
  return {
    id: typeof raw?.id === 'string' ? raw.id.slice(0, 64) : undefined,
    tool: raw?.tool === 'ERASER' ? 'ERASER' : 'BRUSH',
    color: typeof raw?.color === 'string' ? raw.color.slice(0, 16) : '#4a4a4a',
    width: typeof raw?.width === 'number' && Number.isFinite(raw.width) ? Math.min(64, Math.max(0.5, raw.width)) : 3,
    points,
  } as { id?: string; tool: 'BRUSH' | 'ERASER'; color: string; width: number; points: number[][] }
}

/**
 * 成员资格变了（踢人 / 改角色）：按数据库重新算这个用户每个连接的角色。
 * - 没权限了：立刻退出房间并吊销角色，不等客户端「自觉」重新 join
 * - 角色变了：就地更新，再通知前端重新 join 刷新界面
 * 每个连接只发一次 membership:changed。
 */
export async function applyMembershipChange(canvasId: string, userId: string) {
  for (const s of getUserSockets(userId)) {
    const guest = !!(s.data as any)?.user?.guest
    let next: CanvasRole | undefined
    try {
      next = await assertCanvasRole(canvasId, userId, { guest })
    } catch {
      next = undefined
    }
    const cur = rolesOf(s).get(canvasId)
    if (!next) {
      if (cur) {
        rolesOf(s).delete(canvasId)
        s.leave(room(canvasId))
        yjsStore.release(canvasId)
      }
    } else if (cur && cur !== next) {
      rolesOf(s).set(canvasId, next)
    }
    s.emit('membership:changed', { canvasId, reason: 'access' })
  }
}

/** 主动退出（本人点了「退出这面墙」）：只摘服务端权限，不回调前端事件 */
export function revokeCanvasAccess(userId: string, canvasId: string) {
  for (const s of getUserSockets(userId)) {
    if (!rolesOf(s).delete(canvasId)) continue
    s.leave(room(canvasId))
    yjsStore.release(canvasId)
  }
}

/**
 * 改了可见性 / 公开权限之后，把房间里每个连接的角色与数据库对齐：
 * 已经不该看的直接踢出房间（改私密后还在房里偷偷写，就是这条要防的）。
 * 角色没变的人不单独通知，交给房间广播让前端刷新墙信息。
 */
export async function syncCanvasRoom(canvasId: string) {
  const io = getIo()
  if (!io) return
  // fetchSockets() 返回的 RemoteSocket 运行时 API 和本地 Socket 一致（data / leave / emit）
  const sockets = (await io.in(room(canvasId)).fetchSockets()) as unknown as Socket[]
  for (const s of sockets) {
    const user = (s.data as any)?.user
    if (!user) continue
    let next: CanvasRole | undefined
    try {
      next = await assertCanvasRole(canvasId, user.id, { guest: !!user.guest })
    } catch {
      next = undefined
    }
    const cur = rolesOf(s).get(canvasId)
    if (!next) {
      rolesOf(s).delete(canvasId)
      s.leave(room(canvasId))
      yjsStore.release(canvasId)
      s.emit('membership:changed', { canvasId, reason: 'visibility' })
    } else if (cur !== next) {
      rolesOf(s).set(canvasId, next)
    }
  }
}

export function registerGateway(io: Server) {
  setIo(io)

  io.use(async (socket, next) => {
    socket.data.roles = new Map<string, CanvasRole>()
    const token = (socket.handshake.auth?.token as string) || ''
    if (!token) {
      socket.data.user = guestUser()
      return next()
    }
    try {
      const payload = verifyAccess(token)
      const user = await prisma.user.findUnique({ where: { id: payload.sub } })
      if (!user || user.status !== 'ACTIVE') return next(new Error('unauthorized'))
      socket.data.user = { id: user.id, name: user.name, avatar: user.avatarUrl, color: userColor(user.id) }
      next()
    } catch {
      // token 过期/失效时按游客放行，公共墙仍可看
      socket.data.user = guestUser()
      next()
    }
  })

  io.on('connection', (socket: Socket) => {
    const me = socket.data.user

    // 心跳续期在线状态（Engine.IO 默认 25s 一次）：连接还活着就一直算在线，
    // 单靠 join/光标续期的话，坐着不动的 viewer 会从别人的在线列表里消失
    ;(socket.conn as any).on('heartbeat', () => {
      for (const canvasId of rolesOf(socket).keys()) void presence.refresh(canvasId, me.id)
    })

    socket.on('canvas:join', async (payload: any, ack?: (r: JoinAck) => void) => {
      const canvasId = typeof payload?.canvasId === 'string' ? payload.canvasId : ''
      if (!canvasId) return ack?.({ ok: false, code: 'BAD_PAYLOAD' })
      // 同一连接重复 join 同一面墙（改权限后的 rejoin）不再记一次引用
      const already = rolesOf(socket).has(canvasId)
      try {
        const role = await assertCanvasRole(canvasId, me.id, { guest: !!me.guest })
        if (!already) await yjsStore.ensureLoaded(canvasId)
        rolesOf(socket).set(canvasId, role)
        await socket.join(room(canvasId))
        await presence.join(canvasId, me)
        socket.to(room(canvasId)).emit('presence:joined', { id: me.id, name: me.name, color: me.color, avatar: me.avatar })
        const canvas = await prisma.canvas.findUnique({ where: { id: canvasId }, include: { owner: { select: { name: true } } } })
        // 便签只存 authorId，名字在这一步按 id join 出来给客户端
        const authors = await prisma.user.findMany({
          where: { notes: { some: { canvasId } } },
          select: { id: true, name: true },
        })
        ack?.({
          ok: true,
          role,
          presence: (await presence.list(canvasId)) as any,
          snapshot: yjsStore.exportSnapshot(canvasId),
          authors,
          canvas: canvas
            ? { id: canvas.id, name: canvas.name, description: canvas.description, visibility: canvas.visibility, publicRole: (canvas.publicRole === 'EDITOR' ? 'EDITOR' : 'VIEWER') as 'EDITOR' | 'VIEWER', ownerId: canvas.ownerId, ownerName: canvas.owner.name }
            : undefined,
        })
      } catch (e: any) {
        // 重新入房被拒（被踢 / 改私密）：把这条连接上残留的权限一并清掉
        if (rolesOf(socket).delete(canvasId)) {
          await socket.leave(room(canvasId))
          yjsStore.release(canvasId)
        }
        // 没权限是正常业务结果（游客点进私密墙、被踢后重连），别打 error 刷日志
        if (e instanceof CanvasAccessError) logger.warn(`[ws] canvas:join 被拒 ${canvasId} ${e.code}`)
        else logger.error('[ws] canvas:join 失败', canvasId, e?.stack ?? e)
        ack?.({ ok: false, code: e.code ?? 'ERROR' })      }
    })

    /** 写事件统一入口：先证明「你确实在这面墙里」，再看角色够不够写 */
    const guardedWrite = (event: string, handler: (payload: any, ack: any, role: CanvasRole) => void | Promise<void>) =>
      socket.on(event, async (payload: any, ack?: any) => {
        const p = payload ?? {}
        const role = roleIn(socket, p.canvasId)
        if (!role) return ack?.({ ok: false, code: 'NOT_JOINED' })
        if (!canEdit(role)) return ack?.({ ok: false, code: 'FORBIDDEN_VIEWER' })
        try { await handler(p, ack, role) }
        catch (e: any) { ack?.({ ok: false, code: e.code ?? 'ERROR', message: e.message }) }
      })

    /** 编辑者只能动自己写的便签；拥有者不受限 */
    const assertAuthor = (canvasId: string, noteId: string, role: CanvasRole) => {
      if (role === 'OWNER') return
      const authorId = yjsStore.noteAuthor(canvasId, noteId)
      if (authorId !== me.id) {
        const err: any = new Error('只能修改自己写的便签')
        err.code = 'FORBIDDEN_NOT_AUTHOR'
        throw err
      }
    }

    guardedWrite('note:create', async ({ canvasId, note }, ack) => {
      const created = yjsStore.createNote(canvasId, note ?? {}, { id: me.id, name: me.name })
      socket.to(room(canvasId)).emit('note:created', created)
      ack?.({ ok: true, note: created })
    })

    guardedWrite('note:update', async ({ canvasId, noteId, patch }, ack, role) => {
      assertAuthor(canvasId, noteId, role)
      const clean = sanitizePatch(patch)
      if (!Object.keys(clean).length) return ack?.({ ok: false, code: 'EMPTY_PATCH' })
      yjsStore.patchNote(canvasId, noteId, clean)
      socket.to(room(canvasId)).emit('note:updated', { noteId, patch: clean, by: me.id })
      ack?.({ ok: true })
    })

    guardedWrite('note:move', async ({ canvasId, noteId, x, y, rotation, zIndex }, ack, role) => {
      assertAuthor(canvasId, noteId, role)
      // 只写客户端真的传了的字段：旋转只带 rotation，拖拽只带 x/y，不能把别的字段覆盖成 undefined
      const patch: Record<string, number> = {}
      for (const [k, v] of Object.entries({ x, y, rotation, zIndex })) {
        if (typeof v === 'number' && Number.isFinite(v)) patch[k] = k === 'zIndex' ? Math.trunc(v) : v
      }
      if (!Object.keys(patch).length) return ack?.({ ok: false, code: 'EMPTY_PATCH' })
      yjsStore.patchNote(canvasId, noteId, patch)
      socket.to(room(canvasId)).emit('note:moved', { noteId, ...patch, by: me.id })
      ack?.({ ok: true })
    })

    guardedWrite('note:delete', async ({ canvasId, noteId }, ack, role) => {
      assertAuthor(canvasId, noteId, role)
      yjsStore.deleteNote(canvasId, noteId)
      socket.to(room(canvasId)).emit('note:deleted', { noteId, by: me.id })
      ack?.({ ok: true })
    })

    guardedWrite('note:stroke', async ({ canvasId, noteId, stroke }, ack, role) => {
      assertAuthor(canvasId, noteId, role)
      const clean = sanitizeStroke(stroke)
      if (!clean) return ack?.({ ok: false, code: 'BAD_STROKE' })
      // 服务端可能会补一个 id（客户端没带时），广播用补过的，保证各端 id 一致
      const saved = yjsStore.appendStroke(canvasId, noteId, clean)
      socket.to(room(canvasId)).emit('note:stroke', { noteId, stroke: saved, by: me.id })
      ack?.({ ok: true, stroke: saved })
    })

    guardedWrite('note:stroke-undo', async ({ canvasId, noteId, strokeId }, ack, role) => {
      assertAuthor(canvasId, noteId, role)
      if (strokeId) yjsStore.removeStroke(canvasId, noteId, String(strokeId))
      else yjsStore.popStroke(canvasId, noteId)
      socket.to(room(canvasId)).emit('note:stroke-undo', { noteId, strokeId, by: me.id })
      ack?.({ ok: true })
    })

    // 协作光标：任何角色（含 viewer）都可发，但只限自己加入过的墙
    socket.on('cursor:move', ({ canvasId, x, y }: any = {}) => {
      if (!roleIn(socket, canvasId)) return
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return
      presence.setCursor(canvasId, me.id, { x, y })
      socket.to(room(canvasId)).emit('cursor:moved', { userId: me.id, x, y })
    })

    socket.on('canvas:leave', async ({ canvasId }: any = {}) => {
      if (!roleIn(socket, canvasId)) return
      rolesOf(socket).delete(canvasId)
      await socket.leave(room(canvasId))
      await presence.leave(canvasId, me.id)
      socket.to(room(canvasId)).emit('presence:left', { userId: me.id })
      yjsStore.release(canvasId)
    })

    socket.on('disconnect', async () => {
      // 只通知「他确实在的那些房间」，别把下线事件广播给全站
      const joined = [...rolesOf(socket).keys()]
      rolesOf(socket).clear()
      for (const canvasId of joined) {
        await presence.leave(canvasId, me.id)
        getIo()?.to(room(canvasId)).emit('presence:left', { userId: me.id })
        yjsStore.release(canvasId)
      }
    })
  })
}
