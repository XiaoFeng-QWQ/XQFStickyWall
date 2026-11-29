import { Router } from 'express'
import { prisma } from '../../config/prisma'
import { requireAuth, type AuthedRequest } from '../../middleware/auth'
import { applyMembershipChange } from '../realtime/gateway'
import { audit } from '../../lib/audit'

export const inviteRoutes = Router()
inviteRoutes.use(requireAuth)

const VALID = (i: { usedAt: Date | null; expiresAt: Date | null }) =>
  !i.usedAt && (!i.expiresAt || i.expiresAt > new Date())

/** 我收到的、还没处理的邀请（按注册邮箱匹配） */
inviteRoutes.get('/pending', async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const user = await prisma.user.findUnique({ where: { id: me.id }, select: { email: true } })
    if (!user) return res.json([])
    const invites = await prisma.invitation.findMany({
      where: {
        usedAt: null,
        canvas: { deletedAt: null },
        AND: [
          // 优先按 id 认领；没绑定 id 的（对方注册前发的）再按邮箱匹配
          { OR: [{ inviteeId: me.id }, { inviteeId: null, email: user.email }] },
          { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        ],
      },
      include: {
        canvas: { select: { id: true, name: true, visibility: true } },
        inviter: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
    })
    res.json(invites.map((i) => ({
      id: i.id,
      role: i.role,
      createdAt: i.createdAt,
      canvas: i.canvas,
      inviterName: i.inviter.name,
    })))
  } catch (e) { next(e) }
})

/** 接受邀请：把自己加成成员 */
inviteRoutes.post('/:id/accept', async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const invite = await prisma.invitation.findUnique({ where: { id: req.params.id }, include: { canvas: true } })
    if (!invite || !VALID(invite) || !invite.canvas || invite.canvas.deletedAt) {
      return res.status(404).json({ code: 'INVITE_INVALID' })
    }
    const user = await prisma.user.findUnique({ where: { id: me.id }, select: { email: true } })
    // 绑定过 id 的只认这个 id；没绑定的才退回邮箱比对（大小写不敏感）
    const mine = invite.inviteeId
      ? invite.inviteeId === me.id
      : !!invite.email && invite.email.toLowerCase() === String(user?.email ?? '').toLowerCase()
    if (!mine) return res.status(403).json({ code: 'INVITE_EMAIL_MISMATCH' })
    if (invite.canvas.ownerId === me.id) return res.status(400).json({ code: 'OWNER_ALREADY' })
    await prisma.canvasMember.upsert({
      where: { canvasId_userId: { canvasId: invite.canvasId, userId: me.id } },
      create: { canvasId: invite.canvasId, userId: me.id, role: invite.role, invitedById: invite.inviterId },
      update: { role: invite.role },
    })
    await prisma.invitation.update({ where: { id: invite.id }, data: { usedAt: new Date(), usedById: me.id } })
    await audit(me.id, 'invite.accept', 'canvas', invite.canvasId, req, { inviteId: invite.id, role: invite.role })
    await applyMembershipChange(invite.canvasId, me.id)
    res.json({ canvasId: invite.canvasId })
  } catch (e) { next(e) }
})

/** 忽略邀请：标记已处理，列表里不再出现 */
inviteRoutes.post('/:id/decline', async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const invite = await prisma.invitation.findUnique({ where: { id: req.params.id } })
    if (!invite || !VALID(invite)) return res.status(404).json({ code: 'INVITE_INVALID' })
    const user = await prisma.user.findUnique({ where: { id: me.id }, select: { email: true } })
    const mine = invite.inviteeId
      ? invite.inviteeId === me.id
      : !!invite.email && invite.email.toLowerCase() === String(user?.email ?? '').toLowerCase()
    if (!mine) return res.status(403).json({ code: 'INVITE_EMAIL_MISMATCH' })
    await prisma.invitation.update({ where: { id: invite.id }, data: { usedAt: new Date(), usedById: me.id } })
    res.status(204).end()
  } catch (e) { next(e) }
})

/** 旧邀请链接已停用：给老链接一个明确答复，而不是 404 */
inviteRoutes.get('/:token', (_req, res) => res.status(410).json({ code: 'INVITE_DISABLED' }))
