export type CanvasRole = 'OWNER' | 'EDITOR' | 'VIEWER'
export type CanvasVisibility = 'PRIVATE' | 'PUBLIC'
export type StrokeTool = 'BRUSH' | 'ERASER'

export interface UserDTO {
  id: string
  name: string
  email: string
  avatarUrl?: string | null
  role: string
}

export interface StrokeDTO {
  id?: string
  tool: StrokeTool
  color: string
  width: number
  points: number[][]
}

export interface StickyNoteDTO {
  id: string
  authorId: string
  authorName?: string
  kind: string
  x: number
  y: number
  width: number
  height: number
  rotation: number
  zIndex: number
  color: string
  content: string
  strokes: StrokeDTO[]
}

export interface CanvasDTO {
  id: string
  name: string
  description?: string | null
  visibility: CanvasVisibility
  ownerId: string
  ownerName?: string
}

export interface PresenceUser {
  id: string
  name: string
  color: string
  avatar?: string | null
  cursorX?: number
  cursorY?: number
}
