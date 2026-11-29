import http from 'node:http'
import { Server } from 'socket.io'
import { app } from './app'
import { env, corsOrigins } from './config/env'
import { registerGateway } from './modules/realtime/gateway'
import { logger } from './config/logger'
import { gracefulShutdown } from './shutdown'

const server = http.createServer(app)
const io = new Server(server, {
  cors: { origin: corsOrigins, credentials: true },
  transports: ['websocket', 'polling'],
})
registerGateway(io)

server.listen(env.PORT, env.HOST, () => logger.info(`xqf-sticky-wall server on ${env.HOST}:${env.PORT}`))

// 容器重启 / Ctrl+C 时先把没落库的便签写掉，别丢掉最后半秒画的东西
let shuttingDown = false
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    if (shuttingDown) return
    shuttingDown = true
    logger.info(`[server] 收到 ${signal}，开始优雅退出`)
    void gracefulShutdown(io)
  })
}
