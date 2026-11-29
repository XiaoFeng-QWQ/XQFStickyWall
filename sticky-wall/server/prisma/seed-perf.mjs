process.env.DATABASE_URL ||= 'mysql://root:root@127.0.0.1:3306/xqf_sticky_wall'
const { PrismaClient } = await import('@prisma/client')
const prisma = new PrismaClient()

const admin = await prisma.user.findUnique({ where: { email: process.env.ADMIN_EMAIL || 'admin@localhost' } })
if (!admin) throw new Error(`run prisma db seed first (no admin user ${process.env.ADMIN_EMAIL || 'admin@localhost'})`)

const canvasId = 'canvas_perf_seed'
await prisma.canvas.upsert({
  where: { id: canvasId },
  update: {},
  create: { id: canvasId, name: '性能测试墙 (2000)', visibility: 'PUBLIC', ownerId: admin.id },
})
await prisma.canvasMember.upsert({
  where: { canvasId_userId: { canvasId, userId: admin.id } },
  update: {},
  create: { canvasId, userId: admin.id, role: 'OWNER' },
})

const existing = await prisma.stickyNote.count({ where: { canvasId } })
if (existing < 2000) {
  const colors = ['#fff6c8', '#e9f2e4', '#e3eef5', '#f6e2e2', '#efe7f4']
  const data = []
  for (let i = 0; i < 2000; i++) {
    data.push({
      canvasId, authorId: admin.id,
      x: (i % 50) * 260, y: Math.floor(i / 50) * 240,
      width: 220, height: 200,
      color: colors[i % colors.length],
      content: `便签 #${i + 1}`,
      zIndex: i,
    })
  }
  await prisma.stickyNote.createMany({ data })
}

console.log('perf canvas notes:', await prisma.stickyNote.count({ where: { canvasId } }))
await prisma.$disconnect()
