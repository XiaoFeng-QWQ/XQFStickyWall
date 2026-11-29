import type { Server } from 'socket.io'
import { yjsStore } from './modules/realtime/yjs.store'
import { prisma } from './config/prisma'
import { redis } from './config/redis'
import { logger } from './config/logger'

/**
 * 优雅退出：先断开连接（不再有新写入），再把内存里还没落库的便签写掉，最后断 DB/Redis。
 *
 * 为什么要这一步：便签落库有 500ms 去抖，`docker compose restart` / `kill` 时
 * 最后半秒画的东西本来会丢。这里把窗口压到「进程被 kill -9 才会丢」。
 *
 * 注意：Windows 上 `process.kill(pid, 'SIGTERM')` 是直接杀进程、不走这个 handler；
 * 生产是 Linux 容器（SIGTERM 正常），本地调试用 Ctrl+C（SIGINT）。
 */
export async function gracefulShutdown(io: Server, opts: { exit?: boolean; timeoutMs?: number } = {}) {
  const { exit = true, timeoutMs = 8000 } = opts

  const timer = setTimeout(() => {
    logger.error(`[server] 退出前落库超过 ${timeoutMs}ms，放弃剩余改动`)
    if (exit) process.exit(1)
  }, timeoutMs)
  timer.unref()

  try {
    await new Promise<void>((resolve) => io.close(() => resolve()))
    await yjsStore.flushAll()
    logger.info('[server] 已把内存里的便签改动落库')
  } catch (e) {
    logger.error('[server] 退出前落库失败', e)
  } finally {
    clearTimeout(timer)
  }

  if (!exit) return
  await prisma.$disconnect().catch(() => {})
  await redis.quit().catch(() => {})
  process.exit(0)
}
