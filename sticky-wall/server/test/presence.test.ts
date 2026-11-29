import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { presence } from '../src/modules/realtime/presence'
import { redis } from '../src/config/redis'

/**
 * 在线状态（Redis）语义回归。
 * 优化前的毛病：两个人的房间，40 秒内没人再 join，成员集合就整体过期，
 * 「在线人数」直接归零；长时间不动的人也会从在线列表里掉出去。
 */

const tag = crypto.randomUUID().replace(/-/g, '').slice(0, 8)
const canvasId = `test_presence_${tag}`
const userA = { id: `pa_${tag}`, name: '甲', color: '#111111' }
const userB = { id: `pb_${tag}`, name: '乙', color: '#222222' }

const membersKey = `canvas:${canvasId}:users`
const userKey = (id: string) => `canvas:${canvasId}:user:${id}`

after(async () => {
  await redis.del(membersKey, userKey(userA.id), userKey(userB.id))
  await redis.quit()
})

test('入房后能查到，集合不会被单个记录的 TTL 带走', async () => {
  await presence.join(canvasId, userA)
  await presence.join(canvasId, userB)

  const list = await presence.list(canvasId)
  assert.deepEqual(list.map((u) => u.id).sort(), [userA.id, userB.id].sort())
  assert.equal(list.find((u) => u.id === userA.id)?.name, '甲')

  // 集合的 TTL 明显长于单人记录的 TTL，不会被很快带走
  const setTtl = await redis.ttl(membersKey)
  assert.ok(setTtl > 90, `成员集合 TTL 应该 > 90s，实际 ${setTtl}`)
})

test('心跳/光标续期后单人记录仍然在', async () => {
  await redis.expire(userKey(userA.id), 1)
  await presence.refresh(canvasId, userA.id)
  const ttl = await redis.ttl(userKey(userA.id))
  assert.ok(ttl > 60, `续期后 TTL 应该回到 90s 左右，实际 ${ttl}`)

  await presence.setCursor(canvasId, userA.id, { x: 12, y: 34 })
  const cursor = await redis.hgetall(userKey(userA.id))
  assert.equal(cursor.cursorX, '12')
  assert.equal(cursor.cursorY, '34')
})

test('记录真过期了，list 会把它从集合里剔掉而不是报错', async () => {
  // 模拟：这个人异常退出，哈希已过期但集合里还留着 id
  await redis.del(userKey(userB.id))
  const list = await presence.list(canvasId)
  assert.deepEqual(list.map((u) => u.id), [userA.id])
  assert.equal(await redis.sismember(membersKey, userB.id), 0, '过期 id 应该被清出集合')
})

test('离开后立刻从列表消失', async () => {
  await presence.leave(canvasId, userA.id)
  assert.deepEqual(await presence.list(canvasId), [])
  assert.equal(await redis.exists(userKey(userA.id)), 0)
})
