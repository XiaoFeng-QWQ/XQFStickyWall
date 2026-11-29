import { after, test } from 'node:test'
import assert from 'node:assert/strict'

// 必须在 import env.ts 之前覆盖（.env 里 OAuth 是空串，用了 ??= 也不会生效）
process.env.GITHUB_CLIENT_ID = 'test-github-client'
process.env.GITHUB_CLIENT_SECRET = 'test-github-secret'
process.env.MICROSOFT_CLIENT_ID = 'test-ms-client'
process.env.MICROSOFT_CLIENT_SECRET = 'test-ms-secret'
process.env.MICROSOFT_TENANT = 'common'
process.env.APP_URL = 'https://wall.test'

const { enabledProviders, startOAuthUrl, peekOAuthFlow, handleOAuthCallback, safeRedirect } = await import(
  '../src/modules/auth/oauth'
)
const { redis } = await import('../src/config/redis')

const createdStates: string[] = []
const track = (state: string) => {
  createdStates.push(state)
  return state
}

after(async () => {
  if (createdStates.length) await redis.del(...createdStates.map((s) => `oauth:state:${s}`))
  await redis.quit()
})

test('safeRedirect 只放行站内路径', () => {
  assert.equal(safeRedirect('/canvas/abc?x=1'), '/canvas/abc?x=1')
  assert.equal(safeRedirect('/'), '/')
  assert.equal(safeRedirect('https://evil.example'), '/')
  assert.equal(safeRedirect('//evil.example'), '/')
  assert.equal(safeRedirect('/\\evil.example'), '/')
  assert.equal(safeRedirect('canvas'), '/')
  assert.equal(safeRedirect(undefined), '/')
  assert.equal(safeRedirect('x'.repeat(400)), '/')
})

test('配了 client id/secret 的 provider 才会出现', () => {
  const ids = enabledProviders().map((p) => p.id)
  assert.deepEqual(ids, ['github', 'microsoft'])
})

test('GitHub 授权地址带 PKCE、正确的回调地址和 state', async () => {
  const { url, state } = await startOAuthUrl('github', { redirect: '/settings' })
  track(state)

  const u = new URL(url)
  assert.equal(u.origin + u.pathname, 'https://github.com/login/oauth/authorize')
  assert.equal(u.searchParams.get('client_id'), 'test-github-client')
  assert.equal(u.searchParams.get('response_type'), 'code')
  assert.equal(u.searchParams.get('scope'), 'read:user user:email')
  assert.equal(u.searchParams.get('state'), state)
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256')
  assert.ok((u.searchParams.get('code_challenge') ?? '').length >= 43)
  assert.equal(u.searchParams.get('redirect_uri'), 'https://wall.test/api/auth/github/callback')

  const raw = await redis.get(`oauth:state:${state}`)
  assert.ok(raw)
  const stored = JSON.parse(raw)
  assert.equal(stored.provider, 'github')
  assert.equal(stored.redirect, '/settings')
  assert.ok(stored.verifier)
  assert.equal(await peekOAuthFlow(state), 'login')
})

test('Microsoft 授权地址随 MICROSOFT_TENANT 变化，且带 openid/User.Read scope', async () => {
  const { url, state } = await startOAuthUrl('microsoft', { redirect: 'https://evil.example' })
  track(state)

  const u = new URL(url)
  assert.equal(u.origin + u.pathname, 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize')
  assert.equal(u.searchParams.get('scope'), 'openid profile email User.Read')
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(u.searchParams.get('redirect_uri'), 'https://wall.test/api/auth/microsoft/callback')

  // 开放重定向被清掉
  const stored = JSON.parse((await redis.get(`oauth:state:${state}`)) ?? '{}')
  assert.equal(stored.redirect, '/')
})

test('绑定流程的 state 标记为 bind', async () => {
  const { state } = await startOAuthUrl('github', { redirect: '/settings', userId: 'user_1' })
  track(state)
  assert.equal(await peekOAuthFlow(state), 'bind')
})

test('回调：缺 code 或 state 不对直接拒绝，不会发外网请求', async () => {
  await assert.rejects(
    () => handleOAuthCallback('github', '', 'whatever'),
    (e: any) => e.code === 'OAUTH_DENIED',
  )
  await assert.rejects(
    () => handleOAuthCallback('github', 'some-code', 'deadbeefdeadbeef'),
    (e: any) => e.code === 'OAUTH_STATE',
  )
})
