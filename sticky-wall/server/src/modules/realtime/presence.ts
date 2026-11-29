import { redis } from '../../config/redis'

/**
 * 在线状态（Redis）。
 *
 * 两个 key：
 *   canvas:{id}:users      房间成员集合（smembers 拿人）
 *   canvas:{id}:user:{uid} 单人信息哈希（名字/颜色/光标）
 *
 * 过期策略：单条记录 TTL 90s，靠 socket 心跳（25s 一次）+ 光标 + 入房续期；
 * 集合本身 180s。这样「连着但一直不动」的人不会被误判成离线，
 * 而进程崩掉/连接异常残留的记录最多 90 秒后自己消失。
 */
const TTL = 90
const SET_TTL = TTL * 2

const membersKey = (canvasId: string) => `canvas:${canvasId}:users`
const userKey = (canvasId: string, userId: string) => `canvas:${canvasId}:user:${userId}`

export const presence = {
  async join(canvasId: string, user: { id: string; name: string; color: string; avatar?: string | null }) {
    const p = redis.pipeline()
    p.sadd(membersKey(canvasId), user.id)
    p.hset(userKey(canvasId, user.id), {
      id: user.id, name: user.name, color: user.color, avatar: user.avatar ?? '', ts: Date.now(),
    })
    p.expire(userKey(canvasId, user.id), TTL)
    p.expire(membersKey(canvasId), SET_TTL)
    await p.exec()
  },

  /** 心跳续期：连接还活着就把在线记录续上，避免「人还在、别人列表里却没有」 */
  async refresh(canvasId: string, userId: string) {
    const p = redis.pipeline()
    p.expire(userKey(canvasId, userId), TTL)
    p.expire(membersKey(canvasId), SET_TTL)
    await p.exec()
  },

  async leave(canvasId: string, userId: string) {
    const p = redis.pipeline()
    p.srem(membersKey(canvasId), userId)
    p.del(userKey(canvasId, userId))
    await p.exec()
  },

  async list(canvasId: string) {
    const ids = await redis.smembers(membersKey(canvasId))
    if (!ids.length) return []
    // 一次 pipeline 取回所有哈希；顺手把已经过期的 id 从集合里剔掉
    const rows = await redis.pipeline(ids.map((id) => ['hgetall', userKey(canvasId, id)])).exec()
    const out: { id: string; name: string; color: string; avatar: string | null }[] = []
    const stale: string[] = []
    ids.forEach((id, i) => {
      const h = (rows?.[i]?.[1] ?? null) as Record<string, string> | null
      if (h?.id) out.push({ id: h.id, name: h.name, color: h.color, avatar: h.avatar || null })
      else stale.push(id)
    })
    if (stale.length) await redis.srem(membersKey(canvasId), ...stale)
    return out
  },

  async setCursor(canvasId: string, userId: string, cursor: { x: number; y: number }) {
    const p = redis.pipeline()
    p.hset(userKey(canvasId, userId), { cursorX: cursor.x, cursorY: cursor.y, ts: Date.now() })
    p.expire(userKey(canvasId, userId), TTL)
    p.expire(membersKey(canvasId), SET_TTL)
    await p.exec()
  },
}
