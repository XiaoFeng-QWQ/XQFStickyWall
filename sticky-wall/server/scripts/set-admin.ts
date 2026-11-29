/**
 * 运维脚本：把某个账号改成管理员，或直接建一个管理员。
 *
 *   npx tsx scripts/set-admin.ts --username XiaoFengQWQ --email wall@xfcode.top --password 'xxx'
 *   npx tsx scripts/set-admin.ts --from admin@localhost --username XiaoFengQWQ --email wall@xfcode.top --password 'xxx'
 *
 * --from 指定「改造哪个已有账号」（保留它名下的墙和便签）；不传就按 email 新建/更新。
 */
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 ? process.argv[i + 1] : undefined
}

async function main() {
  const username = arg('username')
  const email = arg('email')?.toLowerCase()
  const password = arg('password')
  const from = arg('from')?.toLowerCase()

  if (!username || !email || !password) {
    console.error('用法: --username <名字> --email <邮箱> --password <密码> [--from <旧邮箱>]')
    process.exit(1)
  }

  const passwordHash = await bcrypt.hash(password, 12)
  const data = { username, email, name: username, passwordHash, role: 'ADMIN' as const, emailVerifiedAt: new Date() }

  const existing = from
    ? await prisma.user.findUnique({ where: { email: from } })
    : await prisma.user.findUnique({ where: { email } })

  let user
  if (existing) {
    user = await prisma.user.update({ where: { id: existing.id }, data })
    console.log(`已更新账号：${from ?? email} → ${username} <${email}>，名下的墙和便签都还在`)
  } else {
    user = await prisma.user.create({ data })
    console.log(`已创建管理员：${username} <${email}>`)
  }
  console.log('id:', user.id, '| role:', user.role)
}

main()
  .catch((e) => { console.error(e); process.exit(1) })
  .finally(() => prisma.$disconnect())
