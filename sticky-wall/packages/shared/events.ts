export const C2S = {
  Join: 'canvas:join',
  Leave: 'canvas:leave',
  CursorMove: 'cursor:move',
  NoteCreate: 'note:create',
  NoteUpdate: 'note:update',
  NoteMove: 'note:move',
  NoteDelete: 'note:delete',
  Stroke: 'note:stroke',
  StrokeUndo: 'note:stroke-undo',
} as const

export const S2C = {
  Joined: 'presence:joined',
  Left: 'presence:left',
  Presence: 'presence:list',
  CursorMoved: 'cursor:moved',
  NoteCreated: 'note:created',
  NoteUpdated: 'note:updated',
  NoteMoved: 'note:moved',
  NoteDeleted: 'note:deleted',
  Stroke: 'note:stroke',
  StrokeUndo: 'note:stroke-undo',
  CanvasDissolved: 'canvas:dissolved',
  MembershipChanged: 'membership:changed',
  Error: 'error',
} as const

export interface CanvasMeta {
  id: string
  name: string
  description?: string | null
  visibility: 'PUBLIC' | 'PRIVATE'
  /** 公开时登录用户的默认权限；游客恒为 VIEWER */
  publicRole?: 'VIEWER' | 'EDITOR'
  ownerId: string
  ownerName: string
}

export interface JoinAck {
  ok: boolean
  code?: string
  role?: 'OWNER' | 'EDITOR' | 'VIEWER'
  presence?: { id: string; name: string; color: string; avatar?: string | null }[]
  snapshot?: unknown[]
  /** 这面墙里所有便签作者的 id→昵称，客户端按 id 换名字用 */
  authors?: { id: string; name: string }[]
  canvas?: CanvasMeta
}
