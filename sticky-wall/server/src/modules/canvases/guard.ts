import { prisma } from '../../config/prisma'
import type { CanvasRole } from '@prisma/client'

export class CanvasAccessError extends Error {
  constructor(public code: 'NOT_FOUND' | 'FORBIDDEN', msg: string) { super(msg) }
}

/** 内置公共墙 id（SystemSetting.public_canvas_id）：这面墙不允许改成私密 */
export async function builtinPublicCanvasId(): Promise<string | null> {
  const setting = await prisma.systemSetting.findUnique({ where: { key: 'public_canvas_id' } })
  return (setting?.value as { canvasId?: string } | null)?.canvasId ?? null
}

/**
 * 解析某人对画布的角色。
 * - 内置公共墙（SystemSetting.public_canvas_id）：游客只读，登录用户默认可写
 * - 其他公开画布：游客 / 非成员登录用户都只读，需要被加成 EDITOR 才能写
 * - 私有画布：必须本人或成员，游客一律拒绝
 */
export async function assertCanvasRole(
  canvasId: string,
  userId: string,
  opts: { guest?: boolean } = {},
): Promise<CanvasRole> {
  const canvas = await prisma.canvas.findUnique({ where: { id: canvasId } })
  if (!canvas || canvas.deletedAt) throw new CanvasAccessError('NOT_FOUND', 'canvas not found')

  if (opts.guest) {
    if (canvas.visibility === 'PUBLIC') return 'VIEWER'
    throw new CanvasAccessError('FORBIDDEN', 'login required')
  }

  if (canvas.ownerId === userId) return 'OWNER'

  const member = await prisma.canvasMember.findUnique({
    where: { canvasId_userId: { canvasId, userId } },
  })
  if (member) return member.role

  if (canvas.visibility === 'PUBLIC') {
    // 公开墙对登录用户的默认权限由墙主决定：只读（默认）/ 可写；游客恒为只读
    return canvas.publicRole === 'EDITOR' ? 'EDITOR' : 'VIEWER'
  }
  throw new CanvasAccessError('FORBIDDEN', 'no membership')
}

export const canEdit = (role: CanvasRole) => role === 'OWNER' || role === 'EDITOR'
export const canManage = (role: CanvasRole) => role === 'OWNER'
