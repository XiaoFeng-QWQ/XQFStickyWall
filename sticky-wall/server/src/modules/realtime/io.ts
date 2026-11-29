import type { Server, Socket } from 'socket.io'

let server: Server | null = null

export function setIo(io: Server) {
  server = io
}

/** 给 REST 路由用：解散画布时广播给房间里的所有人 */
export function getIo(): Server | null {
  return server
}

/** 某个用户当前的所有连接（改角色/踢人时要按数据库重新算他们的权限） */
export function getUserSockets(userId: string): Socket[] {
  if (!server) return []
  const out: Socket[] = []
  for (const s of server.sockets.sockets.values()) {
    if ((s.data as any)?.user?.id === userId) out.push(s)
  }
  return out
}

/**
 * 当前在线的真实用户数（不含游客）。
 * 直接数连接表，而不是 Redis 里的累计集合——那个集合只在正常断开时收缩，
 * 进程被杀/测试跑一半都会留下幽灵，管理台「在线协作」会长期虚高。
 */
export function countOnlineUsers(): number {
  if (!server) return 0
  const ids = new Set<string>()
  for (const s of server.sockets.sockets.values()) {
    const user = (s.data as any)?.user
    if (user?.id && !user.guest) ids.add(user.id)
  }
  return ids.size
}
