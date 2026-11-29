import crypto from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { validate } from '../../middleware/validate'
import { requireAuth, type AuthedRequest } from '../../middleware/auth'
import { prisma } from '../../config/prisma'
import { audit } from '../../lib/audit'
import { assertCanvasRole, builtinPublicCanvasId, canManage, CanvasAccessError } from './guard'
import { getIo } from '../realtime/io'
import { applyMembershipChange, revokeCanvasAccess, syncCanvasRoom } from '../realtime/gateway'
import { S2C } from '@xqf/shared'
import { sendMail, mailShell } from '../../lib/mail'

export const canvasRoutes = Router()
canvasRoutes.use(requireAuth)

const createSchema = z.object({ name: z.string().min(1).max(128), description: z.string().max(1000).optional() })

canvasRoutes.post('/', validate(createSchema), async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const canvas = await prisma.canvas.create({
      data: {
        name: req.body.name, description: req.body.description, ownerId: me.id, visibility: 'PRIVATE',
        members: { create: { userId: me.id, role: 'OWNER' } },
      },
    })
    await audit(me.id, 'canvas.create', 'canvas', canvas.id, req)
    res.status(201).json(canvas)
  } catch (e) { next(e) }
})

canvasRoutes.get('/', async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const [owned, joined, publicOnes] = await Promise.all([
      prisma.canvas.findMany({ where: { ownerId: me.id, deletedAt: null }, orderBy: { updatedAt: 'desc' } }),
      prisma.canvas.findMany({ where: { members: { some: { userId: me.id } }, ownerId: { not: me.id }, deletedAt: null }, orderBy: { updatedAt: 'desc' } }),
      prisma.canvas.findMany({ where: { visibility: 'PUBLIC', deletedAt: null, members: { none: { userId: me.id } } }, orderBy: { updatedAt: 'desc' }, take: 50 }),
    ])
    res.json({ owned, joined, public: publicOnes })
  } catch (e) { next(e) }
})

canvasRoutes.get('/:id', async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const role = await assertCanvasRole(req.params.id, me.id)
    const canvas = await prisma.canvas.findUnique({ where: { id: req.params.id }, include: { owner: { select: { id: true, name: true } } } })
    if (!canvas || canvas.deletedAt) return res.status(404).json({ code: 'NOT_FOUND' })
    const notes = await prisma.stickyNote.findMany({
      where: { canvasId: canvas.id, status: 'NORMAL' },
      include: { strokes: true, author: { select: { id: true, name: true } } },
      orderBy: { zIndex: 'asc' },
    })
    res.json({
      ...canvas,
      myRole: role,
      notes: notes.map((n) => ({
        id: n.id, authorId: n.authorId, authorName: n.author.name, kind: n.kind,
        x: n.x, y: n.y, width: n.width, height: n.height, rotation: n.rotation, zIndex: n.zIndex,
        color: n.color, content: n.content ?? '',
        strokes: n.strokes.map((s) => ({ tool: s.tool, color: s.color, width: s.width, points: s.points })),
      })),
    })
  } catch (e) {
    if (e instanceof CanvasAccessError) return res.status(e.code === 'FORBIDDEN' ? 403 : 404).json({ code: e.code })
    next(e)
  }
})

canvasRoutes.patch('/:id', async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const role = await assertCanvasRole(req.params.id, me.id)
    if (!canManage(role)) return res.status(403).json({ code: 'FORBIDDEN' })
    const visibility = req.body.visibility === 'PUBLIC' || req.body.visibility === 'PRIVATE' ? req.body.visibility : null
    const publicRole = req.body.publicRole === 'EDITOR' || req.body.publicRole === 'VIEWER' ? req.body.publicRole : null
    // 内置公共墙是 /public 的落点，必须保持公开，否则分享入口会兜底挑到别的墙
    if (visibility === 'PRIVATE' && (await builtinPublicCanvasId()) === req.params.id) {
      return res.status(400).json({ code: 'BUILTIN_PUBLIC_CANVAS' })
    }
    const before = await prisma.canvas.findUnique({ where: { id: req.params.id }, select: { visibility: true, publicRole: true } })
    const data: any = {}
    if (req.body.name) data.name = req.body.name
    if (req.body.description !== undefined) data.description = req.body.description
    if (visibility) data.visibility = visibility
    if (publicRole) data.publicRole = publicRole
    const canvas = await prisma.canvas.update({ where: { id: req.params.id }, data })
    await audit(me.id, 'canvas.update', 'canvas', canvas.id, req, { visibility: canvas.visibility })
    if (before && (before.visibility !== canvas.visibility || before.publicRole !== canvas.publicRole)) {
      // 先把房间里已经没权限的连接踢掉并吊销角色：不能只靠前端收到通知后「自觉」重新入房
      await syncCanvasRoom(canvas.id)
      // 再让剩下的人重新入房，刷新墙信息（公开/私密、可写/只读）
      getIo()?.to(`canvas:${canvas.id}`).emit(S2C.MembershipChanged, {
        canvasId: canvas.id,
        reason: before.visibility !== canvas.visibility ? 'visibility' : 'access',
      })
    }
    res.json(canvas)
  } catch (e) { next(e) }
})

canvasRoutes.delete('/:id', async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const role = await assertCanvasRole(req.params.id, me.id)
    if (!canManage(role)) return res.status(403).json({ code: 'FORBIDDEN' })
    await prisma.canvas.update({ where: { id: req.params.id }, data: { deletedAt: new Date() } })
    await audit(me.id, 'canvas.delete', 'canvas', req.params.id, req)
    getIo()?.to(`canvas:${req.params.id}`).emit(S2C.CanvasDissolved, { canvasId: req.params.id })
    res.status(204).end()
  } catch (e) { next(e) }
})

// —— 成员 ——
canvasRoutes.post('/:id/leave', async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const canvas = await prisma.canvas.findUnique({ where: { id: req.params.id } })
    if (!canvas || canvas.deletedAt) return res.status(404).json({ code: 'NOT_FOUND' })
    if (canvas.ownerId === me.id) return res.status(400).json({ code: 'OWNER_CANNOT_LEAVE' })
    await prisma.canvasMember.deleteMany({ where: { canvasId: canvas.id, userId: me.id } })
    await audit(me.id, 'canvas.leave', 'canvas', canvas.id, req)
    // 本人退出：服务端立刻收掉他在这个房间里的写权限
    revokeCanvasAccess(me.id, canvas.id)
    res.status(204).end()
  } catch (e) { next(e) }
})
canvasRoutes.get('/:id/members', async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    await assertCanvasRole(req.params.id, me.id)
    const members = await prisma.canvasMember.findMany({
      where: { canvasId: req.params.id },
      include: { user: { select: { id: true, name: true, email: true, avatarUrl: true } } },
    })
    res.json(members.map((m) => ({ userId: m.userId, role: m.role, name: m.user.name, email: m.user.email, avatarUrl: m.user.avatarUrl })))
  } catch (e) { next(e) }
})

/** 发邀请：写一条 pending 邀请；不管这个邮箱有没有注册都返回成功 */
canvasRoutes.post('/:id/invites', async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const role = await assertCanvasRole(req.params.id, me.id)
    if (!canManage(role)) return res.status(403).json({ code: 'FORBIDDEN' })
    const canvas = await prisma.canvas.findUnique({ where: { id: req.params.id } })
    if (!canvas || canvas.deletedAt) return res.status(404).json({ code: 'NOT_FOUND' })
    const nextRole = req.body.role === 'EDITOR' ? 'EDITOR' : 'VIEWER'
    const email = String(req.body.email ?? '').trim().toLowerCase()
    if (!email) return res.status(400).json({ code: 'EMAIL_REQUIRED' })
    const owner = await prisma.user.findUnique({ where: { id: canvas.ownerId }, select: { email: true } })
    // 对方注册过就直接按 id 绑定，没注册就只留 email 等他自己注册后认领
    const invitee = await prisma.user.findUnique({ where: { email }, select: { id: true } })
    // 邀请墙主自己没意义；同样回成功，不暴露「这个邮箱是不是你」
    if (owner?.email.toLowerCase() !== email) {
      // 同一个邮箱重复邀请时不再堆行：有未处理的邀请就改角色
      const existing = await prisma.invitation.findFirst({
        where: { canvasId: canvas.id, email, usedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      })
      if (existing) {
        await prisma.invitation.update({ where: { id: existing.id }, data: { role: nextRole, inviterId: me.id, inviteeId: invitee?.id ?? null } })
      } else {
        // token 只是表上的唯一键，不再对外暴露，也不再能当链接用
        await prisma.invitation.create({
          data: { token: crypto.randomBytes(24).toString('hex'), canvasId: canvas.id, inviterId: me.id, role: nextRole, email, inviteeId: invitee?.id ?? null },
        })
      }
      await audit(me.id, 'invite.create', 'canvas', canvas.id, req, { email, role: nextRole })
      // 邮件通知对方（不阻塞接口；没配 SMTP 时 sendMail 自己会跳过）
      const inviter = await prisma.user.findUnique({ where: { id: me.id }, select: { name: true } })
      const url = `${process.env.APP_URL ?? ''}/`
      const roleText = nextRole === 'EDITOR' ? '可编辑' : '只读'
      void sendMail({
        to: email,
        subject: `${inviter?.name ?? '有人'} 邀请你加入「${canvas.name}」`,
        text: `${inviter?.name ?? '有人'} 邀请你加入 XQFStickyWall「${canvas.name}」，权限：${roleText}。登录后在大厅「我收到的邀请」里点接受即可：${url}`,
        html: mailShell('你收到一份邀请', `
          <p style="margin:0 0 10px;font-size:14px;line-height:1.7"><b>${inviter?.name ?? '有人'}</b> 邀请你加入「${canvas.name}」，权限是 <b>${roleText}</b>。</p>
          <p style="margin:0 0 16px;font-size:14px;line-height:1.7">登录后在大厅「我收到的邀请」里点「接受」才会真正加入。</p>
          <p style="margin:0"><a href="${url}" style="display:inline-block;padding:9px 18px;background:#e8cf8f;color:#4a4a4a;border:2px solid #3f3a33;border-radius:255px 15px 225px 15px/15px 225px 15px 255px;text-decoration:none">去 XQFStickyWall 看看</a></p>`),
      })
    }
    res.status(201).json({ ok: true })
  } catch (e) { next(e) }
})

/** 墙主查看还没被处理的邀请 */
canvasRoutes.get('/:id/invites', async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const role = await assertCanvasRole(req.params.id, me.id)
    if (!canManage(role)) return res.status(403).json({ code: 'FORBIDDEN' })
    const items = await prisma.invitation.findMany({
      where: {
        canvasId: req.params.id,
        usedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, role: true, email: true, createdAt: true, expiresAt: true, invitee: { select: { id: true, name: true } } },
    })
    res.json(items)
  } catch (e) { next(e) }
})

/** 墙主撤回邀请：设过期时间，对方大厅里就看不到了 */
canvasRoutes.delete('/:id/invites/:inviteId', async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const role = await assertCanvasRole(req.params.id, me.id)
    if (!canManage(role)) return res.status(403).json({ code: 'FORBIDDEN' })
    const invite = await prisma.invitation.findFirst({
      where: { id: req.params.inviteId, canvasId: req.params.id, usedAt: null },
    })
    if (!invite) return res.status(404).json({ code: 'INVITE_NOT_FOUND' })
    await prisma.invitation.update({ where: { id: invite.id }, data: { expiresAt: new Date() } })
    await audit(me.id, 'invite.revoke', 'canvas', req.params.id, req, { inviteId: invite.id })
    res.status(204).end()
  } catch (e) { next(e) }
})

canvasRoutes.patch('/:id/members/:userId/role', async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const role = await assertCanvasRole(req.params.id, me.id)
    if (!canManage(role)) return res.status(403).json({ code: 'FORBIDDEN' })
    const canvas = await prisma.canvas.findUnique({ where: { id: req.params.id } })
    if (!canvas || canvas.deletedAt) return res.status(404).json({ code: 'NOT_FOUND' })
    if (canvas.ownerId === req.params.userId) return res.status(400).json({ code: 'CANNOT_CHANGE_OWNER' })
    const target = await prisma.canvasMember.findUnique({
      where: { canvasId_userId: { canvasId: req.params.id, userId: req.params.userId } },
    })
    if (!target) return res.status(404).json({ code: 'NOT_MEMBER' })
    const nextRole = req.body.role === 'EDITOR' ? 'EDITOR' : req.body.role === 'VIEWER' ? 'VIEWER' : null
    if (!nextRole) return res.status(400).json({ code: 'BAD_ROLE' })
    const updated = await prisma.canvasMember.update({ where: { id: target.id }, data: { role: nextRole } })
    await audit(me.id, 'canvas.member_role', 'canvas', req.params.id, req, { userId: req.params.userId, role: nextRole })
    await applyMembershipChange(canvas.id, req.params.userId)
    res.json(updated)
  } catch (e) { next(e) }
})

canvasRoutes.delete('/:id/members/:userId', async (req, res, next) => {
  try {
    const me = (req as unknown as AuthedRequest).user
    const role = await assertCanvasRole(req.params.id, me.id)
    if (!canManage(role)) return res.status(403).json({ code: 'FORBIDDEN' })
    const canvas = await prisma.canvas.findUnique({ where: { id: req.params.id } })
    if (!canvas || canvas.deletedAt) return res.status(404).json({ code: 'NOT_FOUND' })
    if (canvas.ownerId === req.params.userId) return res.status(400).json({ code: 'CANNOT_REMOVE_OWNER' })
    await prisma.canvasMember.deleteMany({ where: { canvasId: req.params.id, userId: req.params.userId } })
    // 被踢的人：立刻退出房间、吊销角色，再通知前端重新 join（会失败 → 回大厅）
    await applyMembershipChange(canvas.id, req.params.userId)
    res.status(204).end()
  } catch (e) { next(e) }
})
