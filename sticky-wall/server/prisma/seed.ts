import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

/**
 * 只建「管理员 + 内置公共墙」，不再生成任何测试账号。
 * 管理员来自环境变量：
 *   ADMIN_USERNAME（登录名）/ ADMIN_EMAIL / ADMIN_PASSWORD / ADMIN_NAME
 * 已存在（按 email 找）就什么都不改，避免每次重启把密码重置掉。
 */
async function main() {
  const username = process.env.ADMIN_USERNAME || 'admin'
  const email = (process.env.ADMIN_EMAIL || 'admin@localhost').toLowerCase()
  const name = process.env.ADMIN_NAME || username
  const password = process.env.ADMIN_PASSWORD

  const admin = await prisma.user.upsert({
    where: { email },
    update: {},
    create: {
      email,
      username,
      name,
      passwordHash: password ? await bcrypt.hash(password, 12) : null,
      role: 'ADMIN',
      emailVerifiedAt: new Date(),
    },
  })

  const publicCanvas = await prisma.canvas.upsert({
    where: { id: 'canvas_public_seed' },
    update: {},
    create: {
      id: 'canvas_public_seed',
      name: '公共留言墙',
      description: '随便写，别太过分。',
      visibility: 'PUBLIC',
      // 内置公共墙：游客能看，登录用户默认就能写
      publicRole: 'EDITOR',
      ownerId: admin.id,
    },
  })

  await prisma.canvasMember.upsert({
    where: { canvasId_userId: { canvasId: publicCanvas.id, userId: admin.id } },
    update: {},
    create: { canvasId: publicCanvas.id, userId: admin.id, role: 'OWNER' },
  })

  const existing = await prisma.stickyNote.count({ where: { canvasId: publicCanvas.id } })
  if (existing === 0) {
    await prisma.stickyNote.create({
      data: {
        canvasId: publicCanvas.id, authorId: admin.id,
        x: 140, y: 110, width: 240, height: 180, rotation: -1, zIndex: 1, color: '#fff6c8',
        content: '欢迎来到 XQFStickyWall！\n拖我移动、双击改字、右下角缩放，点一下便签用上方工具条旋转。',
      },
    })
    await prisma.stickyNote.create({
      data: {
        canvasId: publicCanvas.id, authorId: admin.id,
        x: 460, y: 180, width: 220, height: 160, rotation: 2, zIndex: 2, color: '#e9f2e4',
        content: '这是公共画布，任何登录用户都能看；会员可以改自己贴的便签。',
      },
    })
  }

  await prisma.systemSetting.upsert({
    where: { key: 'public_canvas_id' },
    update: { value: { canvasId: publicCanvas.id } },
    create: { key: 'public_canvas_id', value: { canvasId: publicCanvas.id } },
  })

  console.log('seed done')
}

main()
  .catch((e) => { console.error(e); process.exit(1) })
  .finally(() => prisma.$disconnect())
