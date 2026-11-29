import { io, type Socket } from 'socket.io-client'

let socket: Socket | null = null

export function connectSocket(): Socket {
  if (socket) return socket
  socket = io('/', {
    auth: { token: localStorage.getItem('access') ?? '' },
    transports: ['websocket'],
  })
  return socket
}

export function getSocket() { return socket }

/** 登录/退出后同步 token：游客连过之后必须重连才能拿到真实身份 */
export function setSocketToken(token: string | null) {
  if (!socket) return
  ;(socket.auth as Record<string, unknown>) = { token: token ?? '' }
  socket.disconnect().connect()
}
